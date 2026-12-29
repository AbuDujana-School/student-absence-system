(function (root) {
  'use strict';

  // Print-center helpers use the same toast surface as the exam command page.
  // Keep this bridge local so a missing optional notifier can never abort a print action.
  function notify(message, type) {
    if (typeof root.showToast === 'function') return root.showToast(message, type || 'info');
    if (root.console && typeof root.console.warn === 'function') root.console.warn('[Exam Print Center] ' + String(message || ''));
  }

  function schoolDisplayContext() {
    try {
      if (typeof root.getExamSchoolDisplayContext === 'function') {
        var context = root.getExamSchoolDisplayContext();
        if (context && typeof context === 'object') return context;
      }
    } catch (_) {}
    var subtitle = val(document.getElementById('exam-command-subtitle') &&
      document.getElementById('exam-command-subtitle').textContent);
    var stored = {};
    try { stored = JSON.parse(root.localStorage.getItem('abudujana_school_context_v1') || '{}') || {}; } catch (_) {}
    return {
      countryName:val(stored.countryName),
      ministryName:val(stored.ministryName),
      schoolName:val(stored.schoolName || (subtitle.match(/(مدرسة\s+[^•|]+)/) || [])[1])
    };
  }
  function termLabel() {
    var subtitle = val(document.getElementById('exam-command-subtitle') &&
      document.getElementById('exam-command-subtitle').textContent);
    var pageText = val(document.body && document.body.innerText);
    var source = subtitle + ' ' + pageText;
    var semester = source.match(/الفصل الدراسي\s*(الأول|الثاني)/);
    var round = source.match(/الدور\s*(الأول|الثاني)/);
    return [
      semester ? 'الفصل الدراسي ' + semester[1] : '',
      round ? 'الدور ' + round[1] : ''
    ].filter(Boolean).join(' • ');
  }
  function printDateToday() {
    return new Date().toLocaleDateString('ar-OM',{timeZone:'Asia/Muscat'});
  }
  function officialHeaderHtml(title,subtitle,leftHtml) {
    var context = schoolDisplayContext();
    var officialLines = [context.countryName,context.ministryName,context.schoolName]
      .filter(Boolean).map(esc).join('<br>');
    return '<header class="official-header"><div class="header-right">' + officialLines +
      '</div><div class="header-center"><h1>' + esc(title) +
      '</h1><p>' + esc(subtitle || termLabel()) + '</p></div><div class="header-left">' +
      (leftHtml || 'إدارة الكنترول والاختبارات<br>تاريخ الطباعة: ' + esc(printDateToday())) +
      '</div></header>';
  }
  function committeeRangeLabel(numbers) {
    var sorted = (numbers || []).map(Number).filter(Number.isFinite).sort(function(a,b){return a-b;});
    if (!sorted.length) return 'لا توجد لجان مسجلة';
    var contiguous = sorted.every(function(value,index){return index===0 || value===sorted[index-1]+1;});
    return contiguous ? 'لجنة ' + sorted[0] + ' إلى ' + sorted[sorted.length-1]
      : sorted.map(function(value){return 'لجنة ' + value;}).join('، ');
  }

  var ROOT_ID = 'official-exam-print-root';
  var STYLE_ID = 'official-exam-print-runtime-style';
  var initialized = false;
  var printing = false;
  // A report build must resolve the committee schedule once. The live schedule
  // builder expands every exam into per-committee records and is intentionally
  // not called repeatedly from nested report loops.
  var printBaseRecords = null;
  var printSnapshotCache = null;
  var printCenterDateContext = null;
  var printCenterHydrationScheduled = false;
  var previewBuilding = false;
  var printOfficialReadActive = false;
  function withPrintDataSnapshot(callback) {
    if (!printOfficialReadActive && window.ExamDistributionWorkspace?.activeMode &&
        typeof window.ExamDistributionWorkspace.withOfficialRead === 'function') {
      printOfficialReadActive = true;
      try {
        return window.ExamDistributionWorkspace.withOfficialRead(function () {
          return withPrintDataSnapshot(callback);
        });
      } finally {
        printOfficialReadActive = false;
      }
    }
    if (printBaseRecords !== null) return callback();
    var source = [];
    try {
      source = typeof state !== 'undefined' && state && typeof getActiveCommittees === 'function'
        ? getActiveCommittees() : [];
    } catch (error) {
      notify('تعذر قراءة جدول اللجان المحفوظ: ' + val(error && error.message || error), 'error');
      return false;
    }
    printBaseRecords = Array.isArray(source) ? source : [];
    // Derived report data is cached only for this synchronous print operation.
    // This avoids rescanning and cloning the expanded committee schedule once per
    // report date/scope while ensuring no stale data survives a later edit.
    printSnapshotCache = { records:null, recordsByDate:null, assignments:null, rosterMaps:Object.create(null) };
    try { return callback(); }
    finally {
      printBaseRecords = null;
      printSnapshotCache = null;
    }
  }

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
    var p = dateParts(input);
    return p
      ? ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'][p.date.getUTCDay()]
      : val(supplied);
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
    if (record.emergencyParentNumber != null) record = Object.assign({},record,{committeeNum:record.emergencyParentNumber});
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
  function printClassLabel(record) {
    var code = classCode(record);
    if (stageId(record) !== 'grade11') return code;
    var match = code.match(/^(?:11\/|حادي عشر\s+)(\d+)$/);
    if (!match) return code;
    return '11/' + match[1];
  }
  function activeRecords(dateFilter) {
    if (typeof state === 'undefined' || !state || !Array.isArray(state.examSchedule) ||
        typeof getActiveCommittees !== 'function') return [];
    // Do not print ExamConfig seed schedules as official data. A saved cloud
    // revision or a locally queued snapshot is required before official output.
    if (typeof examCloudRevision !== 'undefined' && Number(examCloudRevision) <= 0 &&
        !(typeof examCloudPendingPayload !== 'undefined' && !!examCloudPendingPayload)) return [];
    var source = printBaseRecords !== null ? printBaseRecords : getActiveCommittees();
    if (!Array.isArray(source)) return [];
    var byDate = null;
    if (printSnapshotCache) {
      if (!printSnapshotCache.records) {
        var normalized = source.filter(function (x) {
          return x && dateParts(x.date) && stageId(x) && val(x.uid);
        }).map(function (x) {
          return Object.assign({}, x, {
            uid:val(x.uid), date:dateKey(x.date), stageId:stageId(x),
            grade:val(x.grade), subject:val(x.subject), start:val(x.start), startMin:x.startMin,
            end:val(x.end), periodId:val(x.periodId || x.periodNumber || x.period), room:val(x.room)
          });
        });
        byDate = new Map();
        normalized.forEach(function (record) {
          if (!byDate.has(record.date)) byDate.set(record.date, []);
          byDate.get(record.date).push(record);
        });
        printSnapshotCache.records = normalized;
        printSnapshotCache.recordsByDate = byDate;
      } else {
        byDate = printSnapshotCache.recordsByDate;
      }
      var allowedDates = Array.isArray(dateFilter) && dateFilter.length
        ? Array.from(new Set(dateFilter.map(dateKey).filter(Boolean))) : null;
      if (!allowedDates) return printSnapshotCache.records.slice();
      var selected = [];
      allowedDates.forEach(function (date) {
        var matches = byDate.get(date);
        if (matches) selected.push.apply(selected, matches);
      });
      return selected;
    }
    var allowed = Array.isArray(dateFilter) && dateFilter.length
      ? new Set(dateFilter.map(dateKey).filter(Boolean)) : null;
    return source.filter(function (x) {
      return x && dateParts(x.date) && stageId(x) && val(x.uid) &&
        (!allowed || allowed.has(dateKey(x.date)));
    }).map(function (x) {
      return Object.assign({}, x, {
        uid:val(x.uid), date:dateKey(x.date), stageId:stageId(x),
        grade:val(x.grade), subject:val(x.subject), start:val(x.start), startMin:x.startMin,
        end:val(x.end), periodId:val(x.periodId || x.periodNumber || x.period), room:val(x.room)
      });
    });
  }
  function recordsFor(date, scope, periodId) {
    return activeRecords().filter(function (x) {
      if (x.date !== date) return false;
      var recordPeriod = resolvedPrintPeriodId(x);
      if (periodId !== undefined && recordPeriod !== String(periodId || '')) return false;
      return scope === 'core' ? ['grade9','grade10','grade11'].includes(x.stageId)
        : scope === 'grade12' ? x.stageId === 'grade12' : true;
    });
  }
  function uniqueDates(records) {
    return Array.from(new Set((records || []).map(function (x) { return dateKey(x.date); }).filter(Boolean))).sort();
  }
  function specialCommitteeRecords(dateFilter) {
    var api = root.ExamSpecialCommittee;
    if (!api || typeof api.getPrintRecords !== 'function') return [];
    var cached = printSnapshotCache && Array.isArray(printSnapshotCache.specialCommitteeRecords)
      ? printSnapshotCache.specialCommitteeRecords : null;
    var source = cached || api.getPrintRecords();
    if (printSnapshotCache && !cached) printSnapshotCache.specialCommitteeRecords = source.slice();
    var allowed = Array.isArray(dateFilter) && dateFilter.length
      ? new Set(dateFilter.map(dateKey)) : null;
    return source.filter(function (record) {
      return record && dateParts(record.date) && (!allowed || allowed.has(dateKey(record.date)));
    });
  }
  function specialTimeLabel(record) {
    var segments = Array.isArray(record && record.segments) ? record.segments : [];
    return segments.map(function (segment) {
      return String(segment.start || '') + ' – ' + String(segment.end || '');
    }).filter(Boolean).join('، ') ||
      (String(record && record.start || '') + ' – ' + String(record && record.end || ''));
  }
  function specialCommitteeRecordsForScope(date, scope, periodId) {
    var coreStages = ['grade9','grade10','grade11'];
    var records = specialCommitteeRecords([date]).filter(function (record) {
      var stages = Array.isArray(record.stageIds) ? record.stageIds : [];
      return scope === 'grade12' ? stages.includes('grade12') :
        stages.some(function (stageId) { return coreStages.includes(stageId); });
    });
    if (periodId === undefined) return records;
    // A daily special-duty record is appended only to the last relevant exam
    // period, keeping it at the end of the day's signature list.
    var scheduled = activeRecords([date]).concat(
      (Array.isArray(state.examSchedule) ? state.examSchedule : []).filter(function (record) {
        return dateKey(record.date) === date;
      })
    ).filter(function (record) {
      return scope === 'grade12' ? record.stageId === 'grade12' : coreStages.includes(record.stageId);
    });
    // Special appointments are daily duties: list every session once, at the
    // final exam period relevant to the selected grades. Do not place a morning
    // session in period 1 merely because that session overlaps a period-1 exam;
    // the daily signature sheet is consolidated at the day's last period.
    var selectedStages = records.reduce(function (all, special) {
      (Array.isArray(special.stageIds) ? special.stageIds : []).forEach(function (stageId) {
        if (scope === 'grade12' ? stageId === 'grade12' : coreStages.includes(stageId)) all.add(stageId);
      });
      return all;
    }, new Set());
    var lastRelevant = scheduled.filter(function (record) {
      return selectedStages.has(record.stageId) &&
        timeMinutes(record.start) !== null && timeMinutes(record.end) !== null;
    }).sort(function (a, b) {
      return (timeMinutes(a.end) - timeMinutes(b.end)) ||
        (timeMinutes(a.start) - timeMinutes(b.start));
    }).at(-1);
    if (!lastRelevant) return [];
    return records.filter(function () {
      return getExamPeriodId(lastRelevant) === String(periodId || '');
    });
  }
  // Show the full examination span while omitting Oman weekend days (Friday/Saturday).
  // The change is report-only: saved schedules and assignments are never modified.
  function calendarDateSpan(scheduledDates) {
    var valid = (scheduledDates || []).map(dateParts).filter(Boolean);
    if (!valid.length) return [];
    var first = Math.min.apply(null, valid.map(function (item) { return item.date.getTime(); }));
    var last = Math.max.apply(null, valid.map(function (item) { return item.date.getTime(); }));
    var result = [];
    for (var stamp = first; stamp <= last; stamp += 86400000) {
      var date = new Date(stamp);
      var weekday = date.getUTCDay();
      if (weekday === 5 || weekday === 6) continue;
      result.push(dateKey(date.toISOString()));
    }
    return result;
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
        .map(function (x) { return val(x.id) || 'name:' + val(x.name).replace(/\s+/g,' '); }));
      result = result.filter(function (x) { return allowed.has(x.id || 'name:' + x.name); });
    }
    return result;
  }
  function mapsForRoster(coreOnly) {
    var cacheKey = coreOnly ? 'core' : 'all';
    if (printSnapshotCache && printSnapshotCache.rosterMaps[cacheKey]) {
      return printSnapshotCache.rosterMaps[cacheKey];
    }
    var people = teacherRoster(coreOnly), byId = new Map(), byName = new Map(), duplicateNames = new Set();
    people.forEach(function (x) {
      if (x.id) byId.set(x.id, x);
      if (byName.has(x.name)) duplicateNames.add(x.name);
      else byName.set(x.name, x);
    });
    duplicateNames.forEach(function (x) { byName.set(x, null); });
    var result = { people:people, byId:byId, byName:byName };
    if (printSnapshotCache) printSnapshotCache.rosterMaps[cacheKey] = result;
    return result;
  }
  function teacherSpecialty(teacher) {
    var source = teacher && (teacher.source || teacher) || {};
    // The directory may store a broad department in "specialty" (for example
    // "العلوم") while "subject" or the qualification contains the teacher's
    // actual teaching specialty. Prefer a recognized Science subject wherever
    // it appears, so a generic first field cannot hide Physics/Chemistry/Biology.
    var candidates = [
      source.subject, source.subjectName, source.teachingSubject, source.mainSubject,
      source.specialty, source.specialization, source.speciality, source.major,
      source.qualification && (source.qualification.specialty || source.qualification.subject),
      source.academicInfo && (source.academicInfo.specialty || source.academicInfo.subject)
    ];
    var values = [];
    candidates.forEach(function (candidate) {
      var items = Array.isArray(candidate) ? candidate : [candidate];
      items.forEach(function (item) {
        if (item && typeof item === 'object') item = item.name || item.label || item.title || item.value;
        var text = val(item).replace(/\s+/g,' ');
        if (text) values.push(text);
      });
    });
    for (var i = 0; i < values.length; i++) {
      var normalized = typeof normalizeTeacherExamSubject === 'function'
        ? normalizeTeacherExamSubject(values[i]) : values[i];
      if (['الفيزياء','الكيمياء','الأحياء','العلوم البيئية'].includes(normalized)) return normalized;
    }
    for (var j = 0; j < values.length; j++) {
      if (!/^(غير محدد|غير محدد \\(يراقب الكل\\))$/.test(values[j])) return values[j];
    }
    return 'التخصص غير مسجل';
  }
  // The school's Science teaching staff have three specialties for four
  // exam subjects: Physics -> Physics, Chemistry -> Chemistry, and Biology ->
  // Biology + Environmental Science. Keep this print projection explicit so
  // a broader allocation beneficiary token cannot color the wrong teacher row.
  function printScienceTeacherSpecialtyRole(teacher) {
    var source = teacher && (teacher.source || teacher) || {};
    var directoryGroup = val(source.directoryGroup);
    // A specialty-specific directory group is authoritative when available.
    if (directoryGroup === 'science-physics') return 'physics';
    if (directoryGroup === 'science-chemistry') return 'chemistry';
    if (directoryGroup === 'science-biology' || directoryGroup === 'science-environmental') return 'biology';
    var subject = typeof normalizeTeacherExamSubject === 'function'
      ? normalizeTeacherExamSubject(teacherSpecialty(teacher))
      : teacherSpecialty(teacher);
    if (subject === 'الفيزياء') return 'physics';
    if (subject === 'الكيمياء') return 'chemistry';
    if (subject === 'الأحياء' || subject === 'العلوم البيئية') return 'biology';
    return '';
  }

  function correctionReleaseTeacherView(teacher) {
    var source = teacher && (teacher.source || teacher) || {};
    if (typeof getTeacherDirectorySubjectClassification !== 'function') return source;
    // Some staff records keep a broad/generic subject in "subject" while the
    // actual teaching specialty is stored in specialty/major/qualification.
    // Resolve a recognized school teaching subject for this read-only report
    // without mutating the teacher directory or changing allocation rules.
    var candidates = [
      source.subject, source.subjectName, source.teachingSubject, source.mainSubject,
      source.specialty, source.specialization, source.speciality, source.major,
      source.qualification && (source.qualification.specialty || source.qualification.subject),
      source.academicInfo && (source.academicInfo.specialty || source.academicInfo.subject)
    ];
    var selected = '';
    for (var i = 0; i < candidates.length && !selected; i++) {
      var items = Array.isArray(candidates[i]) ? candidates[i] : [candidates[i]];
      for (var j = 0; j < items.length; j++) {
        var candidate = items[j];
        if (candidate && typeof candidate === 'object') {
          candidate = candidate.name || candidate.label || candidate.title || candidate.value;
        }
        candidate = val(candidate).replace(/\s+/g, ' ');
        if (!candidate) continue;
        var normalized = typeof normalizeTeacherExamSubject === 'function'
          ? normalizeTeacherExamSubject(candidate) : candidate;
        if (!normalized || [
          'غير محدد', 'غير محدد (يراقب الكل)', 'غير محدد (يلزم تحديد التخصص)',
          'أخصائي', 'فني', 'إداري / أخرى'
        ].includes(normalized)) continue;
        var classification = getTeacherDirectorySubjectClassification(candidate);
        if (classification && classification.groupId) {
          selected = candidate;
          break;
        }
      }
    }
    if (!selected) return source;
    var currentSubject = val(source.subject);
    var currentNormalized = typeof normalizeTeacherExamSubject === 'function'
      ? normalizeTeacherExamSubject(currentSubject) : currentSubject;
    var selectedNormalized = typeof normalizeTeacherExamSubject === 'function'
      ? normalizeTeacherExamSubject(selected) : selected;
    if (currentNormalized === selectedNormalized) return source;
    return Object.assign({}, source, { subject:selected });
  }

  function printCorrectionRowMatchesTeacherSpecialty(teacher, row) {
    var groupId = val(row && row.groupId);
    var scienceGroup = groupId === 'science' ||
      ['science-physics','science-chemistry','science-biology','science-environmental'].includes(groupId);
    if (!scienceGroup) return true;
    var role = printScienceTeacherSpecialtyRole(teacher);
    if (!role) return false;
    function roleForSubject(value) {
      var subject = typeof normalizeTeacherExamSubject === 'function'
        ? normalizeTeacherExamSubject(value) : val(value);
      if (subject === 'الفيزياء') return 'physics';
      if (subject === 'الكيمياء') return 'chemistry';
      if (subject === 'الأحياء' || subject === 'العلوم البيئية') return 'biology';
      return '';
    }
    var primary = val(row && (row.subjectKey || row.subjectLabel || row.examLabel || row.subject));
    var primarySubject = typeof normalizeTeacherExamSubject === 'function'
      ? normalizeTeacherExamSubject(primary) : primary;
    if (primarySubject === 'العلوم' ||
        primarySubject === 'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)') return true;
    var primaryRole = roleForSubject(primarySubject);
    if (primaryRole) return primaryRole === role;

    // Older released rows sometimes contain only matchSubjects or
    // subjectMatchKeys. Use those saved subject keys before falling back to the
    // legacy group ID, otherwise the teacher row is silently omitted entirely.
    var keys = [];
    [row && row.subjectMatchKeys, row && row.matchSubjects].forEach(function (list) {
      if (Array.isArray(list)) list.forEach(function (value) {
        if (val(value) && !keys.includes(val(value))) keys.push(val(value));
      });
    });
    var matchingRoles = keys.map(roleForSubject).filter(Boolean);
    if (matchingRoles.length) return matchingRoles.includes(role);
    if (groupId === 'science-physics') return role === 'physics';
    if (groupId === 'science-chemistry') return role === 'chemistry';
    if (groupId === 'science-biology' || groupId === 'science-environmental') return role === 'biology';
    return false;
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
    if (printSnapshotCache && printSnapshotCache.assignments) return printSnapshotCache.assignments;
    var map = new Map();
    (Array.isArray(state.assignments) ? state.assignments : []).forEach(function (x) {
      if (x && val(x.uid)) map.set(val(x.uid), x);
    });
    if (printSnapshotCache) printSnapshotCache.assignments = map;
    return map;
  }
  function resolveSavedPerson(assignment, slot, maps) {
    if (!assignment) return null;
    var external = assignment[slot] || assignment[slot+'Manual'];
    if (external && external.externalManual === true && external.externalScope === 'committee-seat')
      return {id:external.id,name:external.name,key:personKey(external),source:external};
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
  function preciseSubject(record) {
    var subject = val(record && record.subject);
    if (!record || record.stageId !== 'grade11' || typeof getStageClassSetting !== 'function') return subject;
    var exam = (Array.isArray(state.examSchedule) ? state.examSchedule : [])
      .find(function (item) { return val(item.id) === val(record.examId || record.id); });
    if (!exam) return subject;
    var setting = getStageClassSetting(exam,record.committeeNum,true);
    // The saved per-section setting is authoritative when a shared exam has distinct tracks.
    if (setting && setting.status === 'none') return '';
    if (setting && setting.status === 'single' && val(setting.subject)) return val(setting.subject);
    if (setting && setting.status === 'groups' && Array.isArray(setting.groups)) {
      var firstGroup = setting.groups.find(function(group){return val(group && group.subject);});
      if (firstGroup) return val(firstGroup.subject);
    }
    return subject;
  }

  function preciseSubjects(record) {
    if (!record || record.stageId !== 'grade11' || typeof getStageClassSetting !== 'function') return [preciseSubject(record)].filter(Boolean);
    var exam = (Array.isArray(state.examSchedule) ? state.examSchedule : [])
      .find(function (item) { return val(item.id) === val(record.examId || record.id); });
    if (!exam) return [preciseSubject(record)].filter(Boolean);
    var setting = getStageClassSetting(exam, record.committeeNum, true);
    if (setting && setting.status === 'none') return [];
    if (setting && setting.status === 'single' && val(setting.subject)) return [val(setting.subject)];
    if (setting && Array.isArray(setting.groups)) {
      var subjects = [...new Set(setting.groups.map(function (group) { return val(group && group.subject); }).filter(Boolean))];
      if (subjects.length) return subjects;
    }
    return [preciseSubject(record)].filter(Boolean);
  }
  function floorPrintSubjectKey(value) {
    return val(value).normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ').trim().toLocaleLowerCase('ar').slice(0,120);
  }

  function timetableModel(dateFilter) {
    var records = activeRecords(dateFilter).filter(function (x) { return ['grade9','grade10','grade11'].includes(x.stageId); });
    var groups = new Map();
    records.forEach(function (x) {
      // Grade 11 may split one committee into multiple subject groups. Emit one
      // timetable row per saved subject so the printed table never falls back
      // to an ambiguous shared exam label.
      var subjects = preciseSubjects(x);
      subjects.forEach(function(subject) {
        if (!subject) return;
        var key = [x.date,x.stageId,val(x.examId || x.id),subject,x.start,x.end,x.periodId,x.room].join('|');
        if (!groups.has(key)) groups.set(key, {
          date:x.date, day:dayName(x.date,x.day), stageId:x.stageId, grade:gradeName(x.stageId,x),
          subject:subject, start:x.start, end:x.end, room:x.room, classes:[], committees:[]
        });
        var group = groups.get(key), code = printClassLabel(x), number = String(x.committeeNum);
        if (code && !group.classes.includes(code)) group.classes.push(code);
        if (number && !group.committees.includes(number)) group.committees.push(number);
      });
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
  function timetableHtml(dateFilter) {
    var model = timetableModel(dateFilter);
    if (!model.length) return '';
    var stageOrder = ['grade9','grade10','grade11'];
    var stageTitles = {grade9:'الصف التاسع',grade10:'الصف العاشر',grade11:'الصف الحادي عشر'};
    var blocks = stageOrder.map(function(stageId) {
      var rows = model.filter(function(item){return item.stageId===stageId;});
      if (!rows.length) return '';
      var allCommittees = Array.from(new Set([].concat.apply([],rows.map(function(item){return item.committees;}))));
      var body = rows.map(function(item) {
        var classes = item.classes.join('، ');
        var subject = esc(item.subject);
        if (item.stageId === 'grade11' && classes) subject += ' (' + esc(classes) + ')';
        var committees = item.committees.map(function(number){return 'لجنة ' + esc(number);}).join('، ');
        var time = item.start && item.end
          ? '<bdi dir="ltr">' + esc(item.start) + ' - ' + esc(item.end) + '</bdi>'
          : 'غير مسجل';
        return '<tr><td class="op-day">' + esc(item.day) + '</td><td class="op-date"><bdi dir="ltr">' +
          esc(displayDate(item.date)) + '</bdi></td><td class="op-subject">' + subject +
          '</td><td class="op-committees">' + committees + '</td><td class="op-time">' + time + '</td></tr>';
      }).join('');
      return '<section class="grade-block"><div class="grade-banner"><span>' +
        esc(stageTitles[stageId]) + '</span><span>اللجان المشمولة: ' +
        esc(committeeRangeLabel(allCommittees)) + '</span></div><table class="op-table"><thead><tr>' +
        '<th class="op-day">اليوم</th><th class="op-date">التاريخ</th><th>المادة الاختبارية (وتفصيل الشعب)</th>' +
        '<th class="op-committees">اللجان المختبرة</th><th class="op-time">وقت الاختبار</th>' +
        '</tr></thead><tbody>' + body + '</tbody></table></section>';
    }).join('');
    return '<section class="op-page">' + officialHeaderHtml(
      'جداول الاختبارات لجميع اللجان',
      termLabel(),
      'إدارة الكنترول والاختبارات<br>الصفوف: التاسع، العاشر، الحادي عشر'
    ) + blocks + '<footer class="op-footer"><span>مسؤول الكنترول: ........................................</span>' +
      '<span>رئيس لجنة الكنترول: ........................................</span>' +
      '<span>اعتماد مدير المدرسة: ........................................</span></footer></section>';
  }

  function getExamPeriodId(record) {
    var number = periodNumber(record);
    return number ? String(number) : val(record && (record.periodId || record.periodNumber || record.period));
  }

  // Use the same period key in every signature-sheet stage. Older timetable
  // snapshots may have clock times but no persisted periodId; infer the approved
  // period from the official start time, and keep genuinely unclassified rows
  // printable instead of grouping them under a key recordsFor() cannot match.
  function resolvedPrintPeriodId(record) {
    var explicit = val(record && (record.periodId || record.periodNumber || record.period));
    if (explicit) return explicit;
    var inferred = typeof getExamPeriodId === 'function' ? val(getExamPeriodId(record)) : '';
    if (inferred) return inferred;
    var number = periodNumber(record) ||
      (typeof whatsappPeriodNumber === 'function' ? Number(whatsappPeriodNumber(record)) : 0);
    return number ? String(number) : 'unclassified';
  }

  function hasTwoExplicitStagePeriods(date, stage, records) {
    var ids = new Set();
    (records || activeRecords()).forEach(function(record) {
      if (!record || record.date !== date || record.stageId !== stage) return;
      var number = periodNumber(Object.assign({},record,{periodId:getExamPeriodId(record)}));
      if (number === 1 || number === 2) ids.add(number);
    });
    return ids.has(1) && ids.has(2);
  }

  function hasTwoExplicitGrade11Periods(date, records) {
    return hasTwoExplicitStagePeriods(date,'grade11',records);
  }

  function matrixModel(dateFilter) {
    var records = activeRecords(dateFilter);
    var specialRows = specialCommitteeRecords(dateFilter);
    var maps = mapsForRoster(false), assignments = assignmentMap();
    var scheduledDates = Array.from(new Set(uniqueDates(records).concat(
      specialRows.map(function (record) { return dateKey(record.date); })
    ))).sort();
    var stageScheduleRecords = records.concat((Array.isArray(state.examSchedule) ? state.examSchedule : [])
      .filter(function (record) { return scheduledDates.includes(dateKey(record.date)); }));
    var dates = calendarDateSpan(scheduledDates);
    var doublePeriodDates = new Set(scheduledDates.filter(function(date) {
      return hasTwoExplicitGrade11Periods(date,stageScheduleRecords);
    }));
    var doublePeriodStageDates = new Set();
    scheduledDates.forEach(function(date) {
      ['grade9','grade10','grade11','grade12'].forEach(function(stage) {
        if (hasTwoExplicitStagePeriods(date,stage,stageScheduleRecords)) doublePeriodStageDates.add(date+'|'+stage);
      });
    });
    var duties = new Map();
    var rosterByKey = new Map();
    teacherRoster(false).forEach(function (teacher) {
      rosterByKey.set(personKey(teacher), teacher);
    });
    function ensureRosterPerson(person) {
      var key = personKey(person);
      if (!key) return;
      if (!rosterByKey.has(key)) {
        rosterByKey.set(key, {
          id:val(person.id),name:val(person.name),key:key,
          source:person.source || person,order:rosterByKey.size
        });
      }
    }
    function ensureDuty(person, date) {
      var key = personKey(person);
      if (!key) return null;
      ensureRosterPerson(person);
      var dutyKey = key + '|' + date;
      if (!duties.has(dutyKey)) duties.set(dutyKey, {
        assignments:[],assignmentsByStage:null,seenUids:new Set(),grade9:false,grade10:false,
        grade11:new Set(),grade12:new Set(),floorMonitor:false,reserve:false
      });
      return duties.get(dutyKey);
    }
    records.forEach(function (committee) {
      var saved = assignments.get(committee.uid);
      if (!saved) return;
      var seenPeople = new Set();
      ['inv1','inv2'].forEach(function (slot) {
        var person = resolveSavedPerson(saved,slot,maps);
        var key = personKey(person);
        if (!person || !key || seenPeople.has(key)) return;
        seenPeople.add(key);
        var duty = ensureDuty(person,committee.date);
        if (!duty || duty.seenUids.has(committee.uid)) return;
        duty.seenUids.add(committee.uid);
        var periodRecord = Object.assign({},committee,{periodId:val(committee.periodId || saved.periodId || saved.periodNumber || saved.period)});
        var period = periodNumber(Object.assign({},periodRecord,{periodId:getExamPeriodId(periodRecord)}));
        var hasTwoPeriods = doublePeriodStageDates.has(committee.date+'|'+committee.stageId);
        var periodMark = hasTwoPeriods && (period === 1 || period === 2) ? 'x'+period : 'x';
        if (committee.stageId === 'grade9') duty.grade9 = true;
        if (committee.stageId === 'grade10') duty.grade10 = true;
        if (committee.stageId === 'grade11') duty.grade11.add(periodMark);
        if (committee.stageId === 'grade12') duty.grade12.add(periodMark);
        var committeeCode = classCode(committee);
        if (!/^\d+\/\d+$/.test(committeeCode)) committeeCode = val(committee.committeeNum);
        duty.assignments.push({
          uid:committee.uid,
          committeeNumber:committeeCode,
          stageId:committee.stageId,
          periodId:getExamPeriodId(periodRecord),
          periodMark:periodMark
        });
      });
    });
    // Project the special committee into each selected grade's daily column.
    // Its unique UID is retained across stages so the hours report counts the
    // continuous supervision window once, even when several grades share it.
    specialRows.forEach(function (record) {
      var selectedStages = Array.isArray(record.stageIds) ? record.stageIds : [];
      [record.inv1, record.requiredMonitorCount === 2 ? record.inv2 : null].forEach(function (person) {
        var personId = personKey(person);
        if (!person || !personId) return;
        var duty = ensureDuty(person, dateKey(record.date));
        if (!duty || duty.seenUids.has(record.uid)) return;
        duty.seenUids.add(record.uid);
        selectedStages.forEach(function (stage) {
          if (!['grade9','grade10','grade11','grade12'].includes(stage)) return;
          var start = timeMinutes(record.start), end = timeMinutes(record.end);
          var matching = stageScheduleRecords.filter(function (exam) {
            if (dateKey(exam.date) !== dateKey(record.date) || exam.stageId !== stage) return false;
            var examStart = timeMinutes(exam.start), examEnd = timeMinutes(exam.end);
            return examStart !== null && examEnd !== null &&
              (record.segments || []).some(function (segment) {
                return examStart < Number(segment.endMin) && Number(segment.startMin) < examEnd;
              });
          });
          var marks = Array.from(new Set(matching.map(function (exam) {
            return periodNumber({periodId:getExamPeriodId(exam)});
          }).filter(function (number) { return number === 1 || number === 2; })));
          if (!marks.length) marks = [0];
          marks.forEach(function (number) {
            var hasTwoPeriods = doublePeriodStageDates.has(dateKey(record.date)+'|'+stage);
            var mark = hasTwoPeriods && (number === 1 || number === 2) ? 'x'+number : 'x';
            if (stage === 'grade9') duty.grade9 = true;
            if (stage === 'grade10') duty.grade10 = true;
            if (stage === 'grade11') duty.grade11.add(mark);
            if (stage === 'grade12') duty.grade12.add(mark);
            duty.assignments.push({
              uid:record.uid,committeeNumber:'خ',stageId:stage,
              periodId:'special-'+String(number || 0),periodMark:mark,specialCommittee:true
            });
          });
        });
      });
    });
    // Only assignments tied to a period in the active committee schedule
    // count in the duty matrix. Orphaned records remain in storage for review.
    var activeFloorPeriodKeys = new Set(records.map(function (record) {
      return dateKey(record.date) + '|' + getExamPeriodId(record);
    }));
    (Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : []).forEach(function (assignment) {
      if (assignment && assignment.manualOnly === true) return;
      var date = dateKey(assignment && assignment.date);
      if (!dates.includes(date) ||
          !activeFloorPeriodKeys.has(date + '|' + val(assignment.periodId))) return;
      // A manually typed external floor monitor belongs on the daily
      // signature sheet only. They are not a teacher-directory member and
      // must never inflate teacher workload, fairness or hours reports.
      var teacherId = val(assignment && assignment.teacherId);
      var externalFloorName = val(assignment && assignment.displayName);
      if (!teacherId || externalFloorName || teacherId.indexOf('manual-floor:') === 0 ||
          assignment.manualOnly === true) return;
      var person = maps.byId.get(teacherId);
      if (!person) return;
      var duty = ensureDuty(person,date);
      if (duty) duty.floorMonitor = true;
    });
    // The saved reserve ledger is independent of committee assignments. Use
    // the same day/period boundary as the floor projection; never infer a
    // reserve duty from unapproved suggestions or turn an external name into a teacher.
    var externalReserves = [], seenExternalReserves = new Set();
    (Array.isArray(state.reserveTeacherAssignments) ? state.reserveTeacherAssignments : []).forEach(function (assignment) {
      if (!assignment) return;
      var date = dateKey(assignment.date), periodId = val(assignment.periodId);
      if (!dates.includes(date) || !activeFloorPeriodKeys.has(date + '|' + periodId)) return;
      var teacherId = val(assignment.teacherId);
      if (assignment.manualOnly === true || teacherId.indexOf('manual-reserve:') === 0) {
        var name = val(assignment.displayName), key = [date,periodId,teacherId || name].join('|');
        if (!name || seenExternalReserves.has(key)) return;
        seenExternalReserves.add(key);
        externalReserves.push({date:date,periodId:periodId,name:name});
        return;
      }
      var person = maps.byId.get(teacherId);
      if (!person) return;
      var duty = ensureDuty(person,date);
      if (duty) duty.reserve = true;
    });
    duties.forEach(function (duty) {
      // Keep every real same-day assignment in the requested grade order:
      // 9, 10, 11, then 12. Committee and period are stable tie-breakers.
      var gradeOrder = {grade9:9,grade10:10,grade11:11,grade12:12};
      function committeeNumber(value) {
        var match = String(value || '').match(/^\s*(\d+)/);
        return match ? Number(match[1]) : 0;
      }
      duty.assignments.sort(function(a,b) {
        return (gradeOrder[a.stageId] || 99) - (gradeOrder[b.stageId] || 99) ||
          committeeNumber(a.committee) - committeeNumber(b.committee) ||
          Number(a.periodId || 0) - Number(b.periodId || 0);
      });
      // Build the grade lookup once after the canonical sort. Matrix rendering
      // reads these stable arrays instead of filtering every teacher/day cell.
      var byStage = new Map();
      duty.assignments.forEach(function(item) {
        if (!byStage.has(item.stageId)) byStage.set(item.stageId, []);
        byStage.get(item.stageId).push(item);
      });
      duty.assignmentsByStage = byStage;
    });
    function matrixTeacherGroup(teacher) {
      var subject = teacherSpecialty(teacher).replace(/[\\u064B-\\u065F\\u0670\\u0640]/g,'').replace(/\s+/g,' ').trim();
      if (/اللغة العربية|عربي/.test(subject)) return 0;
      if (/اللغة الإنجليزية|انجليزي|إنجليزي/.test(subject)) return 1;
      if (/الدراسات الاجتماعية|التاريخ|الجغرافيا الاقتصادية|هذا وطني|الحضارة الإسلامية/.test(subject)) return 2;
      if (/التربية الإسلامية|تربية اسلامية/.test(subject)) return 3;
      if (/رياضيات/.test(subject)) return 4;
      if (/الفيزياء/.test(subject)) return 5;
      if (/الكيمياء/.test(subject)) return 6;
      if (/الأحياء|احياء|العلوم البيئية/.test(subject)) return 7;
      if (/تقنية المعلومات/.test(subject)) return 8;
      if (/رياضة|الرياضة المدرسية/.test(subject)) return 9;
      if (/الفنون التشكيلية/.test(subject)) return 10;
      if (/المهارات الحياتية/.test(subject)) return 11;
      return 99;
    }
    var roster = Array.from(rosterByKey.values()).sort(function(a,b) {
      return matrixTeacherGroup(a)-matrixTeacherGroup(b) ||
        a.name.localeCompare(b.name,'ar') ||
        Number(a.order || 0)-Number(b.order || 0);
    });
    // Derive correction days from the exact, approved grading-release decisions
    // used by the control panel; do not infer them from rest days or absences.
    var releasePlan = null;
    try {
      if (typeof ConstraintValidator !== 'undefined' &&
          typeof ConstraintValidator.buildReleaseMap === 'function') {
        releasePlan = ConstraintValidator.buildReleaseMap(records, roster.map(function(person) {
          return person.source || person;
        }), { skipRecommendationOptimization:true });
      }
    } catch (_) { releasePlan = null; }
    var releaseMap = releasePlan && releasePlan.releaseMap || {};
    function hasCorrectionRelease(teacher, date, stage) {
      // Keep the official release-map check, but first restrict Science rows to
      // the school's exact three-specialty / four-subject print mapping.
      var source = teacher && (teacher.source || teacher);
      if (!source || typeof ConstraintValidator === 'undefined' ||
          typeof ConstraintValidator.isGradingReleaseDay !== 'function') return false;
      var rows = releasePlan && Array.isArray(releasePlan.scheduleRows) ? releasePlan.scheduleRows : [];
      return rows.some(function (row) {
        if (!row || row.status !== 'released' ||
            dateKey(row.releaseDate || row.savedReleaseDate || row.date) !== date ||
            !printCorrectionRowMatchesTeacherSpecialty(source, row)) return false;
        return ConstraintValidator.isGradingReleaseDay(source, date, releaseMap);
      });
    }
    return {roster:roster,dates:dates,duties:duties,records:records,externalReserves:externalReserves,
      releaseMap:releaseMap,hasCorrectionRelease:hasCorrectionRelease,
      doublePeriodDates:doublePeriodDates,doublePeriodStageDates:doublePeriodStageDates};
  }

  function computeColumnWidthsMm(dayCount) {
    // Reserve 0.36mm for the collapsed outer table border so its content
    // cannot extend outside the 287.95mm printable sheet on Chromium/WebView.
    var pageWidthMm = 287.59;
    var numberMm = 6;
    var nameMm = dayCount <= 9 ? 43 : 39;
    var perDayMm = (pageWidthMm - numberMm - nameMm) / Math.max(1, Number(dayCount) || 1);
    // Preserve the reference's exact nine-day column widths; keep a common width per column otherwise.
    var floorMm = dayCount === 9 ? 3.75 :
      Math.min(3.75, Math.max(2.9, Number((perDayMm * .141).toFixed(4))));
    var gradeMm = Number(((perDayMm - floorMm) / 4).toFixed(4));
    var comFontPt = gradeMm >= 5.5 ? 6.2 : gradeMm >= 4.8 ? 5.6 : 5;
    return { numberMm:numberMm, nameMm:nameMm, gradeMm:gradeMm, floorMm:floorMm, comFontPt:comFontPt };
  }

  function matrixHtml(dateFilter) {
    var model = matrixModel(dateFilter);
    if (!model.dates.length || !model.roster.length) return '';
    // Preserve the official teacher-matrix layout and pagination unchanged.
    // Floor-monitor dots are applied only to existing teacher-directory rows.
    var pages = [model.roster.slice(0, 20)];
    for (var pageOffset = 20; pageOffset < model.roster.length; pageOffset += 22) {
      pages.push(model.roster.slice(pageOffset, pageOffset + 22));
    }
    var dims = computeColumnWidthsMm(model.dates.length);
    var pageWidthMm = 287.95, numberWidthMm = dims.numberMm, nameWidthMm = dims.nameMm;
    var gradeWidthMm = dims.gradeMm, floorWidthMm = dims.floorMm, committeeFontPt = dims.comFontPt;
    var start = dateParts(model.dates[0]);
    var startYear = start ? (start.month >= 8 ? start.year : start.year - 1) : 2026;
    var academicYear = startYear + ' / ' + (startYear + 1);
    var semesterSource = termLabel() || 'الفصل الدراسي الأول • الدور الأول';
    var semesterLabel = semesterSource.replace(/^الفصل الدراسي\s*/, '').trim() || 'الأول • الدور الأول';
    var periodRange = displayDate(model.dates[0]) +
      (model.dates.length > 1 ? ' — ' + displayDate(model.dates[model.dates.length - 1]) : '');

    function normalizeArabicName(name) {
      return String(name || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '')
        .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
        .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/عبد\s+/g, 'عبد')
        .replace(/\s+/g, ' ').trim().toLocaleLowerCase('ar');
    }
    function resolveManualFloorName(rawName) {
      var normalized = normalizeArabicName(rawName);
      if (!normalized) return {status:'empty'};
      var exact = model.roster.filter(function (person) { return normalizeArabicName(person.name) === normalized; });
      if (exact.length === 1) return {status:'matched', teacher:exact[0]};
      var tokens = normalized.split(' ').filter(Boolean);
      var partial = model.roster.filter(function (person) {
        var own = normalizeArabicName(person.name).split(' ').filter(Boolean);
        return tokens.every(function (token) { return own.includes(token); });
      });
      if (partial.length === 1) return {status:'matched', teacher:partial[0]};
      if (partial.length || exact.length) return {status:'ambiguous', candidates:partial.length ? partial : exact};
      return {status:'unmatched'};
    }

    // Keep floor-monitor state independent in storage; project saved duties onto the
    // matching teacher row only. Never create duplicate teacher records for a name.
    var activeFloorPeriodKeys = new Set(model.records.map(function (record) {
      return dateKey(record.date) + '|' + getExamPeriodId(record);
    }));
    var manualFloorDots = new Set(), floorWarnings = [], floorWarningKeys = new Set();
    (Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : []).forEach(function (assignment) {
      if (!assignment) return;
      var date = dateKey(assignment.date), periodId = String(assignment.periodId || '');
      if (!model.dates.includes(date) || !activeFloorPeriodKeys.has(date + '|' + periodId)) return;
      var teacher = null, teacherId = String(assignment.teacherId || '');
      var isManualFloorName = assignment.manualOnly === true ||
        teacherId.indexOf('manual-floor:') === 0;
      if (!isManualFloorName && teacherId) {
        teacher = model.roster.find(function (person) { return String(person.id || '') === teacherId; }) || null;
      }
      // Names entered through the manual "آخر" option remain external names,
      // including legacy rows that carry a manual-floor id without manualOnly.
      // They appear in daily reports and WhatsApp, but never create a matrix dot.
      if (!teacher && assignment.displayName && !isManualFloorName) {
        var matched = resolveManualFloorName(assignment.displayName);
        if (matched.status === 'matched') teacher = matched.teacher;
        else {
          var warningKey = date + '|' + String(assignment.displayName);
          if (!floorWarningKeys.has(warningKey)) {
            floorWarningKeys.add(warningKey);
            floorWarnings.push(matched.status === 'ambiguous'
              ? 'يوجد اسم لمراقب الدور يطابق أكثر من معلم؛ يلزم تحديد المعلم الصحيح من الدليل.'
              : 'اسم مراقب الدور غير مرتبط بدليل المعلمين؛ سيظهر في كشف التوقيع والواتساب، ولا يمكن وضع نقطة على صف معلم قبل ربطه بمعلم من الدليل.');
          }
        }
      }
      if (teacher) manualFloorDots.add(personKey(teacher) + '|' + date);
      else if (teacherId && !isManualFloorName) {
        var key = date + '|' + teacherId;
        if (!floorWarningKeys.has(key)) {
          floorWarningKeys.add(key);
          floorWarnings.push('تعذر ربط تكليف مراقب الدور المحفوظ بالمعلم بتاريخ ' + displayDate(date) + '؛ راجع سجل مراقبي الدور.');
        }
      }
    });

    var colgroup = '<colgroup><col style="width:' + numberWidthMm + 'mm"><col style="width:' + nameWidthMm + 'mm">';
    model.dates.forEach(function () {
      for (var c = 0; c < 4; c++) colgroup += '<col style="width:' + gradeWidthMm.toFixed(4) + 'mm">';
      colgroup += '<col style="width:' + floorWidthMm.toFixed(4) + 'mm">';
    });
    colgroup += '</colgroup>';

    var dayHeaders = model.dates.map(function (date, index) {
      var first = model.records.find(function (record) { return dateKey(record.date) === date; });
      var band = index % 2 === 0 ? 'day-a' : 'day-b';
      return '<th class="day-head om-day-head ' + band + '" colspan="5">' +
        '<div class="om-ref-day-name">' + esc(dayName(date, first && first.day)) + '</div>' +
        '<div class="om-ref-day-date"><bdi dir="ltr">' + esc(displayDate(date)) + '</bdi></div></th>';
    }).join('');
    var subHeaders = model.dates.map(function (_date, index) {
      var band = index % 2 === 0 ? 'day-a' : 'day-b';
      return '<th class="stage-subhead om-stage-head ' + band + '">9</th>' +
        '<th class="stage-subhead om-stage-head ' + band + '">10</th>' +
        '<th class="stage-subhead om-stage-head ' + band + '">11</th>' +
        '<th class="stage-subhead om-stage-head ' + band + '">12</th>' +
        '<th class="stage-subhead floor-subhead om-floor-head" title="مراقب الدور / الاحتياط">د/ح</th>';
    }).join('');

    function gradeCell(teacher, date, stage, band) {
      var duty = model.duties.get(personKey(teacher) + '|' + date);
      var items = duty && duty.assignmentsByStage ? (duty.assignmentsByStage.get(stage) || []) :
        (duty && duty.assignments || []).filter(function (item) { return item.stageId === stage; });
      var marks = [];
      items.forEach(function (item) {
        var special = item.specialCommittee === true || String(item.committeeNumber || '') === 'خ';
        var value = special ? 'خ' : String(item.committeeNumber || '').trim();
        if (!value) return;
        var kind = special ? 'special' : 'committee';
        if (!marks.some(function (entry) { return entry.kind === kind && entry.value === value; })) {
          marks.push({kind:kind, value:value});
        }
      });
      if (model.hasCorrectionRelease(teacher, date, stage) &&
          !marks.some(function (entry) { return entry.kind === 'correction'; })) {
        marks.push({kind:'correction', value:'ت'});
      }
      if (!marks.length) return '<td class="om-day-cell om-empty-grade ' + band + '"><span class="om-empty-cell"></span></td>';
      var kinds = new Set(marks.map(function (entry) { return entry.kind; }));
      var cellClass = kinds.size > 1 ? 'om-ref-mixed-cell' :
        (marks[0].kind === 'correction' ? 'om-correction-cell om-ref-correction-cell' :
          (marks[0].kind === 'special' ? 'om-special-cell om-ref-special-cell' : 'om-assigned-cell om-ref-committee-cell'));
      var fontSize = marks.length > 1 ? Math.max(4, committeeFontPt - .9) : committeeFontPt;
      var content = marks.map(function (entry) {
        var size = entry.kind === 'committee' ? fontSize : 7.2;
        return '<span class="om-ref-cell-item om-ref-item-' + entry.kind + '" style="font-size:' +
          size.toFixed(1) + 'pt">' + (entry.kind === 'committee'
            ? '<bdi dir="ltr" class="om-ref-committee-code">' + esc(entry.value) + '</bdi>' : esc(entry.value)) + '</span>';
      }).join('');
      return '<td class="om-day-cell ' + cellClass + '">' + content + '</td>';
    }
    function floorCell(teacher, date, band) {
      var duty = model.duties.get(personKey(teacher) + '|' + date);
      var active = !!(duty && duty.floorMonitor) || manualFloorDots.has(personKey(teacher) + '|' + date);
      var reserve = !!(duty && duty.reserve);
      return '<td class="om-day-cell om-floor-cell ' +
        (active ? 'om-monitor-cell om-floor-active' : reserve ? 'om-reserve-cell' : 'om-empty-grade ' + band) +
        (active && reserve ? ' om-reserve-cell om-combined-support' : '') + '">' +
        (active ? '<span class="om-floor-indicator" role="img" aria-label="مراقب الدور">●</span>' : '') +
        (reserve ? '<span class="om-reserve-indicator" role="img" aria-label="احتياط">ح</span>' : '') + '</td>';
    }

    var output = [];
    if (floorWarnings.length) {
      output.push('<aside id="unmatched-alert" class="om-reference-warning no-print" role="status"><strong>تنبيه مطابقة مراقبي الدور:</strong><ul>' +
        floorWarnings.map(function (warning) { return '<li>' + esc(warning) + '</li>'; }).join('') +
        '</ul><button type="button" class="om-reference-warning-action" data-open-floor-manager>فتح إدارة مراقبي الدور لاختيار المعلم الصحيح من الدليل</button></aside>');
    }
    var serial = 1;
    pages.forEach(function (teacherPage, pageIndex) {
      var header = pageIndex === 0
        ? '<header class="om-reference-header">' +
          '<div class="om-ref-header-right"><div class="om-ref-ministry">وزارة التعليم</div>' +
          '<div class="om-ref-school">مدرسة أبو دجانة الأنصاري للبنين <bdi dir="ltr">(9-12)</bdi></div></div>' +
          '<div class="om-ref-header-center"><h1>كشف توزيع المراقبين ومراقبي الدور — الاختبارات النهائية</h1>' +
          '<div class="om-ref-meta">الفترة: <bdi dir="ltr">' + esc(periodRange) + '</bdi> | عدد المعلمين: <strong>' +
          model.roster.length + '</strong> | الصفوف: <bdi dir="ltr">9 - 10 - 11 - 12</bdi></div></div>' +
          '<div class="om-ref-header-left"><div>الفصل الدراسي: <strong>' + esc(semesterLabel) + '</strong></div>' +
          '<div>العام الدراسي: <strong><bdi dir="ltr">' + esc(academicYear) + '</bdi></strong></div></div></header>' +
          '<div class="om-reference-legend">' +
          '<div class="om-ref-legend-item om-ref-legend-correction"><span class="om-ref-legend-symbol">ت</span><span>تصحيح</span></div>' +
          '<div class="om-ref-legend-item om-ref-legend-special"><span class="om-ref-legend-symbol">خ</span><span>خاصة</span></div>' +
          '<div class="om-ref-legend-item om-ref-legend-floor"><span class="om-ref-legend-symbol">●</span><span>مراقب دور</span></div><div class="om-ref-legend-item om-ref-legend-reserve"><span class="om-ref-legend-symbol">ح</span><span>احتياط</span></div></div>'
        : '';
      var rows = teacherPage.map(function (teacher) {
        var number = serial++;
        var cells = model.dates.map(function (date, index) {
          var band = index % 2 === 0 ? 'day-a' : 'day-b';
          return gradeCell(teacher, date, 'grade9', band) + gradeCell(teacher, date, 'grade10', band) +
            gradeCell(teacher, date, 'grade11', band) + gradeCell(teacher, date, 'grade12', band) +
            floorCell(teacher, date, band);
        }).join('');
        return '<tr class="om-reference-row"><td class="om-index">' + number +
          '</td><td class="om-teacher">' + esc(teacher.name) + '</td>' + cells + '</tr>';
      }).join('');
      output.push('<section class="om-page om-reference-page ' +
        (pageIndex === 0 ? 'om-reference-page-first' : 'om-reference-page-cont') + '">' +
        header + '<table class="om-matrix-table om-reference-table" dir="rtl">' + colgroup +
        '<thead class="om-floor-head-label"><tr><th class="om-index-head" rowspan="2">#</th>' +
        '<th class="om-teacher-head" rowspan="2">اسم المعلم</th>' + dayHeaders +
        '</tr><tr>' + subHeaders + '</tr></thead><tbody>' + rows + '</tbody></table></section>');
    });
    // External reserve names remain a separate print-only appendix, not new
    // directory rows or workload records. Keep five columns per day intact.
    for (var externalOffset = 0; externalOffset < model.externalReserves.length; externalOffset += 18) {
      var externalRows = model.externalReserves.slice(externalOffset,externalOffset + 18);
      output.push('<section class="om-page om-reference-page om-reserve-appendix">' +
        '<header class="om-reference-header"><div class="om-ref-header-center"><h1>الاحتياط — أسماء خارج دليل المعلمين</h1></div></header>' +
        '<table class="om-reference-table om-reserve-appendix-table" dir="rtl"><thead><tr><th>التاريخ</th><th>الفترة</th><th>اسم الاحتياط</th></tr></thead><tbody>' +
        externalRows.map(function(item) {
          return '<tr><td>' + esc(displayDate(item.date)) + '</td><td>' +
            esc(periodLabel(Number(item.periodId)) || item.periodId) + '</td><td>' + esc(item.name) + '</td></tr>';
        }).join('') + '</tbody></table></section>');
    }
    return output.join('');
  }

    function signatureModel(date, scope, periodId, includePreviewIdentity) {
    var rows = recordsFor(date,scope,periodId), assignments = assignmentMap(), maps = mapsForRoster(false);
    rows.sort(function (a,b) {
      var order = ['grade9','grade10','grade11','grade12'];
      return order.indexOf(a.stageId)-order.indexOf(b.stageId) ||
        Number(a.committeeNum)-Number(b.committeeNum) || Number(a.startMin)-Number(b.startMin);
    });
    rows = rows.map(function (x) {
      var saved = assignments.get(x.uid);
      var one = resolveSavedPerson(saved,'inv1',maps);
      var two = resolveSavedPerson(saved,'inv2',maps);
      var dashboardOverride = saved && saved.dashboardManualOverride &&
        (saved.dashboardManualOverride.requiredMonitorCount === 1 || saved.dashboardManualOverride.requiredMonitorCount === 2)
        ? saved.dashboardManualOverride : null;
      var requiredMonitors = dashboardOverride
        ? Number(dashboardOverride.requiredMonitorCount)
        : (typeof getRequiredMonitorCount === 'function' ? Number(getRequiredMonitorCount(x)) : 2);
      return Object.assign({},x,{
        inv1Name:one?one.name:'',
        inv2Name:requiredMonitors === 1 ? 'غير مطلوب' : (two?two.name:''),
        requiredMonitorCount:requiredMonitors,
        inv1Key:personKey(one),inv2Key:personKey(two)
      });
    });
    var specialRows = specialCommitteeRecordsForScope(date,scope,periodId).map(function (record) {
      return Object.assign({},record,{
        inv1Name:String(record.inv1Name || (record.inv1 && record.inv1.name) || ''),
        inv2Name:record.requiredMonitorCount === 1 ? 'غير مطلوب' :
          String(record.inv2Name || (record.inv2 && record.inv2.name) || '')
      });
    });
    var floorMonitors = [], floorGroups = new Map();
    function resolvedPeriod(record) {
      return resolvedPrintPeriodId(record);
    }
    var scheduledOnDate = activeRecords(date).filter(function (record) {
      return record.date === date &&
        (periodId === undefined || resolvedPeriod(record) === String(periodId || ''));
    });
    function floorPeriodInScope(periodRecords) {
      var hasCore = periodRecords.some(function (record) {
        return ['grade9','grade10','grade11'].includes(record.stageId);
      });
      var hasGrade12 = periodRecords.some(function (record) { return record.stageId === 'grade12'; });
      return scope === 'grade12' ? (hasGrade12 && !hasCore) : hasCore;
    }
    function ensureFloorGroup(currentPeriodId, subjectKey, periodRecords, preferredSubjectLabel) {
      if (!periodRecords.length || !floorPeriodInScope(periodRecords)) return null;
      var normalizedSubject = floorPrintSubjectKey(subjectKey || '');
      var groupKey = currentPeriodId + (normalizedSubject ? '|' + normalizedSubject : '');
      if (!floorGroups.has(groupKey)) {
        var firstPeriodRecord = periodRecords[0];
        var periodLabelValue = firstPeriodRecord && typeof getExamPeriodLabel === 'function'
          ? val(getExamPeriodLabel(firstPeriodRecord)) : '';
        var scheduledSubject = normalizedSubject ? (periodRecords.reduce(function (found, record) {
          if (found) return found;
          return preciseSubjects(record).find(function (subject) {
            return floorPrintSubjectKey(subject) === normalizedSubject;
          }) || '';
        }, '') || '') : '';
        var subjectLabel = String(preferredSubjectLabel || scheduledSubject || '').trim();
        floorGroups.set(groupKey, {
          periodId:String(currentPeriodId),
          label:(periodLabelValue || ('الفترة ' + currentPeriodId)) + (subjectLabel ? ' — ' + subjectLabel : ''),
          names:[]
        });
      } else if (preferredSubjectLabel) {
        var current = floorGroups.get(groupKey);
        var periodText = current.label.split(' — ')[0];
        current.label = periodText + ' — ' + String(preferredSubjectLabel).trim();
      }
      return floorGroups.get(groupKey);
    }
    // Labels are stored independently of names so an intentionally empty period
    // is printable as a dash rather than disappearing from the daily sheet.
    var savedFloorLabels = state.floorMonitorSubjectLabels && typeof state.floorMonitorSubjectLabels === 'object'
      ? state.floorMonitorSubjectLabels : {};
    Object.entries(savedFloorLabels).forEach(function (entry) {
      var parts = String(entry[0] || '').split('|');
      var savedDate = parts.shift(), savedPeriodId = parts.shift(), savedSubjectKey = parts.join('|');
      var label = String(entry[1] || '').trim();
      if (savedDate !== date || !savedPeriodId || !savedSubjectKey || !label ||
          (periodId !== undefined && String(periodId || '') !== savedPeriodId)) return;
      var matchingRecords = scheduledOnDate.filter(function (record) {
        return resolvedPeriod(record) === savedPeriodId && preciseSubjects(record).some(function (subject) {
          return floorPrintSubjectKey(subject) === floorPrintSubjectKey(savedSubjectKey);
        });
      });
      ensureFloorGroup(savedPeriodId, savedSubjectKey, matchingRecords, label);
    });
    (Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : [])
      .map(function (item,index) { return {item:item,index:index}; })
      .filter(function (entry) {
        var item = entry.item;
        return dateKey(item.date) === date &&
          (periodId === undefined || val(item.periodId) === String(periodId || ''));
      })
      .forEach(function (entry) {
        var item = entry.item, sourceIndex = entry.index;
        var currentPeriodId = val(item.periodId);
        var periodRecords = scheduledOnDate.filter(function (record) {
          return resolvedPeriod(record) === currentPeriodId &&
            (!item.subjectKey || preciseSubjects(record).some(function (subject) {
              return floorPrintSubjectKey(subject) === floorPrintSubjectKey(item.subjectKey);
            }));
        });
        var subjectKey = floorPrintSubjectKey(item.subjectKey || '');
        var subjectLabel = savedFloorLabels[date + '|' + currentPeriodId + '|' + subjectKey] || '';
        var group = ensureFloorGroup(currentPeriodId, subjectKey, periodRecords, subjectLabel);
        if (!group) return;
        var person = item.displayName
          ? { id:'manual-floor:' + String(item.displayName).trim().toLocaleLowerCase('ar'), name:String(item.displayName).trim() }
          : maps.byId.get(String(item.teacherId || ''));
        if (!person) return;
        var groupedPerson = group.names.find(function (entry) { return entry.id === String(person.id); });
        if (!groupedPerson) {
          groupedPerson = {id:String(person.id),name:person.name,sourceIndexes:[],subjectKeys:[]};
          group.names.push(groupedPerson);
        }
        groupedPerson.sourceIndexes.push(sourceIndex);
        if (subjectKey && !groupedPerson.subjectKeys.includes(subjectKey)) groupedPerson.subjectKeys.push(subjectKey);
      });
    // List each person once per period (deduplicating subject groups), while
    // retaining exact source-ledger positions for an approved edit from the
    // interactive signature preview.
    var floorByPeriod = new Map();
    floorGroups.forEach(function (group) {
      group.names.forEach(function (person) {
        var identity = String(person.id || person.name || '').trim();
        var slotKey = identity + '|' + String(group.periodId || '');
        if (!identity) return;
        var output = floorByPeriod.get(slotKey);
        if (!output) {
          output = {name:person.name,periodId:group.periodId,periodLabel:group.label,
            sourceIndexes:[],subjectKeys:[]};
          floorByPeriod.set(slotKey,output);
        }
        (person.sourceIndexes || []).forEach(function(index) {
          if (!output.sourceIndexes.includes(index)) output.sourceIndexes.push(index);
        });
        (person.subjectKeys || []).forEach(function(key) {
          if (key && !output.subjectKeys.includes(key)) output.subjectKeys.push(key);
        });
      });
    });
    floorByPeriod.forEach(function(item) {
      floorMonitors.push(item);
      if (includePreviewIdentity) floorMonitors[floorMonitors.length-1].key = 'id:' +
        String(item.sourceIndexes.length ? state.floorMonitorAssignments[item.sourceIndexes[0]]?.teacherId || '' : '');
    });
    var reserveTeachers = [], seenReserveSlots = new Set();
    (Array.isArray(state.reserveTeacherAssignments) ? state.reserveTeacherAssignments : [])
      .map(function (item,index) { return {item:item,index:index}; })
      .filter(function (entry) {
        var item = entry.item;
        return item && dateKey(item.date) === date &&
          (periodId === undefined || val(item.periodId) === String(periodId || ''));
      })
      .forEach(function (entry) {
        var item = entry.item, sourceIndex = entry.index;
        var currentPeriodId = val(item.periodId);
        var periodRecords = scheduledOnDate.filter(function (record) {
          return resolvedPeriod(record) === currentPeriodId;
        });
        if (!floorPeriodInScope(periodRecords)) return;
        var teacherId = String(item.teacherId || '');
        var person = item.displayName
          ? { id:teacherId || 'manual-reserve:' + String(item.displayName).toLocaleLowerCase('ar'),
              name:String(item.displayName).trim() }
          : maps.byId.get(teacherId);
        if (!person || !val(person.name)) return;
        // Grade 12 dedicated teachers belong only to the separate paid Grade 12
        // reports. A shared date/period with Grades 9–11 must not leak them into
        // the core reserve signature list.
        var dedicatedGrade12Ids = Array.isArray(state.grade12DedicatedTeacherIds)
          ? state.grade12DedicatedTeacherIds.map(String) : [];
        var isGrade12Dedicated = person.grade12Only === true ||
          dedicatedGrade12Ids.includes(String(teacherId || person.id || '')) ||
          dedicatedGrade12Ids.includes(String(person.id || ''));
        if (scope !== 'grade12' && isGrade12Dedicated) return;
        var identity = String(person.id || person.name || '').trim();
        var slotKey = identity + '|' + currentPeriodId;
        if (!identity || seenReserveSlots.has(slotKey)) return;
        seenReserveSlots.add(slotKey);
        var output = reserveTeachers.find(function(existing) {
          return existing.periodId === currentPeriodId && existing.key === personKey(person);
        });
        if (!output) {
          output = {name:val(person.name),periodId:currentPeriodId,sourceIndexes:[]};
          if (includePreviewIdentity) output.key = personKey(person);
          reserveTeachers.push(output);
        }
        output.sourceIndexes.push(sourceIndex);
      });
    var monitorNames = new Set();
    rows.forEach(function (x) { [x.inv1Key,x.inv2Key].forEach(function (key) { if (val(key)) monitorNames.add(val(key)); }); });
    specialRows.forEach(function (record) {
      [record.inv1, record.requiredMonitorCount === 2 ? record.inv2 : null].forEach(function (person) {
        var key = personKey(person);
        if (key) monitorNames.add(key);
      });
    });
    var first = rows[0] || specialRows[0];
    return {
      date:date,day:dayName(date,first&&first.day),rows:rows,specialRows:specialRows,
      periodLabel:first && typeof getExamPeriodLabel === 'function' ? val(getExamPeriodLabel(first)) : '',
      reserveTeachers:reserveTeachers,
      floorMonitors:floorMonitors,
      monitorCount:monitorNames.size,
    };
  }
  function signatureGradeHtml(record) {
    var code = val(record.previewGrade !== undefined ? record.previewGrade : classCode(record));
    var match = code.match(/^(\d+)\/(\d+)$/);
    if (!match) return '<span class="sig-grade-value" dir="rtl">' + esc(code || (record.previewGrade !== undefined ? '' : '—')) + '</span>';
    // Keep the stored grade/section order (for example 9/1) and isolate it as LTR text.
    // Match the explicit LTR override used by examClassCodeMarkup. dir alone
    // is not sufficient for slash-separated digits embedded in Arabic table cells.
    return '<bdi class="sig-grade-pair" dir="ltr" lang="en" style="direction:ltr;unicode-bidi:bidi-override">' +
      '<span dir="ltr">' + esc(match[1]) + '</span><span dir="ltr">/</span><span dir="ltr">' +
      esc(match[2]) + '</span></bdi>';
  }
  function signaturePeriods(date,scope) {
    var groups = new Map();
    recordsFor(date,scope).forEach(function(record) {
      var id = resolvedPrintPeriodId(record);
      if (!groups.has(id)) {
        var number = periodNumber(record) || (typeof whatsappPeriodNumber === 'function' ? whatsappPeriodNumber(record) : 0);
        var label = typeof getExamPeriodLabel === 'function' ? val(getExamPeriodLabel(record)) : '';
        groups.set(id,{id:id,number:number,startMin:Number(record.startMin || 0),
          label:label || periodLabel(number) || (id === 'unclassified' ? 'الفترة غير المصنفة' : 'الفترة ' + id)});
      }
    });
    return Array.from(groups.values()).sort(function(a,b) {
      if (a.number && b.number && a.number !== b.number) return a.number-b.number;
      if (a.number && !b.number) return -1;
      if (!a.number && b.number) return 1;
      return a.startMin-b.startMin || String(a.id).localeCompare(String(b.id),'ar');
    });
  }
  var signatureTextMetricsCanvas = null;
  var signatureTextMetricsContext = null;
  var signatureTextMetricsCache = new Map();

  function signatureWordWidthMm(word, fontSizePt, fontWeight) {
    var text = String(word || '');
    if (!text) return 0;
    var cacheKey = String(fontWeight || 600) + '|' + String(fontSizePt || 12) + '|' + text;
    if (signatureTextMetricsCache.has(cacheKey)) return signatureTextMetricsCache.get(cacheKey);
    var widthMm = 0;
    try {
      if (!signatureTextMetricsCanvas) {
        signatureTextMetricsCanvas = document.createElement('canvas');
        signatureTextMetricsContext = signatureTextMetricsCanvas.getContext('2d');
      }
      if (signatureTextMetricsContext) {
        signatureTextMetricsContext.font = String(fontWeight || 600) + ' ' +
          String(fontSizePt || 12) + 'pt "Noto Sans Arabic",sans-serif';
        widthMm = signatureTextMetricsContext.measureText(text).width * 25.4 / 96 * 1.08;
      }
    } catch (_) {}
    if (!Number.isFinite(widthMm) || widthMm <= 0) {
      widthMm = Array.from(text).reduce(function(total, character) {
        var code = character.codePointAt(0);
        if (/\s/.test(character)) return total + Number(fontSizePt || 12) * 0.105;
        if ((code >= 0x064B && code <= 0x065F) || code === 0x0670) return total;
        if ((code >= 0x0600 && code <= 0x06FF) || (code >= 0x0750 && code <= 0x077F)) {
          return total + Number(fontSizePt || 12) * 0.19;
        }
        return total + Number(fontSizePt || 12) * 0.16;
      }, 0) * 1.08;
    }
    signatureTextMetricsCache.set(cacheKey, widthMm);
    return widthMm;
  }

  function signatureTextLineCount(value, availableWidthMm, fontSizePt, fontWeight) {
    var text = String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) return 1;
    var maxWidth = Math.max(8, Number(availableWidthMm) || 40);
    var gap = Number(fontSizePt || 12) * 0.105;
    var lines = 1, currentWidth = 0;
    text.split(' ').forEach(function(word) {
      var wordWidth = signatureWordWidthMm(word, fontSizePt, fontWeight);
      if (wordWidth > maxWidth) {
        if (currentWidth > 0) { lines += 1; currentWidth = 0; }
        Array.from(word).forEach(function(character) {
          var characterWidth = signatureWordWidthMm(character, fontSizePt, fontWeight);
          if (currentWidth > 0 && currentWidth + characterWidth > maxWidth) {
            lines += 1;
            currentWidth = 0;
          }
          currentWidth += characterWidth;
        });
        return;
      }
      var combined = currentWidth ? currentWidth + gap + wordWidth : wordWidth;
      if (currentWidth > 0 && combined > maxWidth) {
        lines += 1;
        currentWidth = wordWidth;
      } else {
        currentWidth = combined;
      }
    });
    return Math.max(1, lines);
  }

  function signatureRowMetrics(record, isSpecial) {
    var firstName = val(record && record.inv1Name) || '—';
    var hasSecondMonitor = Number(record && record.requiredMonitorCount || 2) > 1;
    var secondName = val(record && record.inv2Name) || '—';
    var firstLines = signatureTextLineCount(firstName, 59.5, 12.2, 600);
    var secondLines = hasSecondMonitor
      ? signatureTextLineCount(secondName, 59.5, 12.2, 600) : 0;
    var nameLineHeight = 12.2 * 0.35278 * 1.22;
    var nameHeight = hasSecondMonitor
      ? (firstLines + secondLines) * nameLineHeight + 2.2
      : firstLines * nameLineHeight + 3.0;
    var subjectLines = signatureTextLineCount(record && record.subject || '—', 26.5, 11.8, 600);
    var subjectHeight = subjectLines * (11.8 * 0.35278 * 1.2) + 2.0;
    var minimum = hasSecondMonitor || record.previewMergedMonitor ? 17.8 : (isSpecial ? 10.0 : 14.3);
    var height = Math.max(minimum, nameHeight, subjectHeight, 8.5);
    return Math.ceil(height * 10) / 10;
  }

  function signatureFloorRowMetrics(item, compactReserve) {
    // Match a single Grade 10/11 invigilator cell: 59.5mm text width,
    // 12.2pt Arabic type, 1.15 line-height and 0.5mm vertical cell padding.
    var fontSize = 12.2;
    var textWidth = 59.5;
    var lines = signatureTextLineCount(item && item.name || '—', textWidth, fontSize, 600);
    var oneSeatLineHeight = fontSize * 0.35278 * 1.15;
    return Math.ceil(Math.max(8.9, lines * oneSeatLineHeight + 1) * 10) / 10;
  }

  function signaturePartitionRows(items, finalCapacityMm) {
    var count = items.length;
    if (!count) return [];

    // Keep the existing measured A4 row budget and let measured row heights,
    // rather than an arbitrary committee-count ceiling, decide page capacity.
    var pageCapacityMm = 238;
    var prefixHeights = [0];
    items.forEach(function(item, index) {
      prefixHeights[index + 1] = prefixHeights[index] + item.height;
    });

    // feasible[pagesRemaining][start] means that the remaining suffix can
    // fit into exactly that many pages, with the duty lists reserved on the
    // final page only.
    var feasible = Array.from({ length:count + 1 }, function() {
      return new Array(count + 1).fill(false);
    });
    feasible[0][count] = true;

    for (var pagesRemaining = 1; pagesRemaining <= count; pagesRemaining++) {
      var capacity = pagesRemaining === 1 ? finalCapacityMm : pageCapacityMm;
      for (var startIndex = count - pagesRemaining; startIndex >= 0; startIndex--) {
        var latestEnd = count - (pagesRemaining - 1);
        for (var endIndex = startIndex + 1; endIndex <= latestEnd; endIndex++) {
          var rowsHeight = prefixHeights[endIndex] - prefixHeights[startIndex];
          if (rowsHeight > capacity + 0.01) break;
          if (feasible[pagesRemaining - 1][endIndex]) {
            feasible[pagesRemaining][startIndex] = true;
            break;
          }
        }
      }
    }

    // Use the fewest pages that can contain every committee without clipping.
    var minimumPages = 0;
    for (var candidate = 1; candidate <= count; candidate++) {
      if (feasible[candidate][0]) {
        minimumPages = candidate;
        break;
      }
    }
    if (!minimumPages) return [];

    // Fill each earlier page as far as its measured height allows, while
    // preserving a feasible remainder for the next pages. This avoids the
    // previous equal-distribution behavior that left needless blank space.
    var pages = [], cursor = 0;
    for (var remainingPages = minimumPages; remainingPages > 0; remainingPages--) {
      var pageCapacity = remainingPages === 1 ? finalCapacityMm : pageCapacityMm;
      var latestEndIndex = count - (remainingPages - 1);
      var selectedEnd = -1;
      for (var end = cursor + 1; end <= latestEndIndex; end++) {
        var pageHeight = prefixHeights[end] - prefixHeights[cursor];
        if (pageHeight > pageCapacity + 0.01) break;
        if (feasible[remainingPages - 1][end]) selectedEnd = end;
      }
      if (selectedEnd < 0) return [];
      pages.push(items.slice(cursor, selectedEnd));
      cursor = selectedEnd;
    }
    return cursor === count ? pages : [];
  }

  function signaturePages(date,scope,title,periodId,periodHeading,reserveGroupsOverride,preview) {
    var model = preview ? preview.model : signatureModel(date,scope,periodId);
    function editAttr(field,index) {
      return preview ? ' data-sig-sheet="' + preview.index + '" data-sig-field="' + field + '" data-sig-index="' + (index == null ? '' : index) + '"' : '';
    }
    var rowItems = model.rows.map(function(record) {
      return { kind:'committee', record:record, height:signatureRowMetrics(record, false) };
    });
    model.specialRows.forEach(function(record) {
      rowItems.push({ kind:'special', record:record, height:signatureRowMetrics(record, true) });
    });
    var reserveSource = Array.isArray(reserveGroupsOverride)
      ? reserveGroupsOverride.reduce(function(all,group) {
          return all.concat((group.items || []).map(function(item,index) {
            return Object.assign({},item,{
              periodId:group.id,periodLabel:group.label,periodOrder:group.order,serial:index + 1,
              showPeriodLabel:reserveGroupsOverride.length > 1
            });
          }));
        },[])
      : (model.reserveTeachers || []);
    var reserveItems = reserveSource.filter(function(item) {
      return preview || (val(item.name) && val(item.name) !== '—');
    }).map(function(item,index) {
      return {
        name:val(item.name),previewIndex:index,serial:item.serial || index + 1,
        periodId:val(item.periodId || periodId),
        periodLabel:val(item.periodLabel || periodHeading),
        // Preserve the period's column assignment through the height/layout
        // normalization pass; dropping these fields collapses every group
        // into column 1 even when the daily sheet has multiple periods.
        periodOrder:Number(item.periodOrder || 1),
        showPeriodLabel:item.showPeriodLabel === true,
        minHeight:signatureFloorRowMetrics(item,true)
      };
    });
    var floorItems = model.floorMonitors.filter(function(item) {
      return preview || (val(item.name) && val(item.name) !== '—');
    }).map(function(item, index) {
      // Match the compact half-width row scale used by the reserve column.
      return { name:val(item.name),previewIndex:index, serial:index + 1, minHeight:signatureFloorRowMetrics(item,true) };
    });
    if (!preview) {
      if (!rowItems.length && !reserveItems.length && !floorItems.length) return '';
    } else if (!rowItems.length && !reserveItems.length && !floorItems.length) {
      return renderPage([],[],[],[],[],0,1,false);
    }

    var pageBodyCapacityMm = 238;
    var reserveHeaderReserveMm = reserveItems.length ? 16.85 : 0;
    var floorHeaderReserveMm = floorItems.length ? 16.85 : 0;
    var reserveRowsMinimumMm = reserveItems.reduce(function(total,item) { return total + item.minHeight; },0);
    var floorRowsMinimumMm = floorItems.reduce(function(total,item) { return total + item.minHeight; },0);
    // Both duty sections occupy the same horizontal row; reserve space for the taller header only.
    var dutyHeaderReserveMm = Math.max(reserveHeaderReserveMm,floorHeaderReserveMm);
    var dutyRowsMinimumMm = Math.max(reserveRowsMinimumMm,floorRowsMinimumMm);
    var dutyReserveMm = dutyHeaderReserveMm + dutyRowsMinimumMm;
    var smallestCommitteeRow = rowItems.length
      ? Math.min.apply(null, rowItems.map(function(item) { return item.height; })) : 0;
    var dutiesOnCommitteePage = !!(rowItems.length && dutyReserveMm <= pageBodyCapacityMm - smallestCommitteeRow);
    var committeeDutyReserveMm = dutiesOnCommitteePage ? dutyReserveMm : 0;
    var finalCapacityMm = pageBodyCapacityMm - committeeDutyReserveMm;
    var committeePages = rowItems.length
      ? signaturePartitionRows(rowItems, finalCapacityMm) : [];
    if (rowItems.length && !committeePages.length) {
      // A large reserve/floor roster must not force a committee row out of its own page.
      dutiesOnCommitteePage = false;
      committeeDutyReserveMm = 0;
      finalCapacityMm = pageBodyCapacityMm;
      committeePages = signaturePartitionRows(rowItems, finalCapacityMm, 0);
    }
    if (rowItems.length && !committeePages.length) {
      // Keep an unusually long single row intact; the page may grow rather than clip its text.
      committeePages = rowItems.map(function(item) { return [item]; });
    }

    var reserveOnlyPages = [], combinedDutyOnlyPage = false;
    var floorOnlyPages = [];
    function splitDutyItems(items, headerReserveMm) {
      var pages = [], capacity = pageBodyCapacityMm - headerReserveMm;
      var currentChunk = [], currentHeight = 0;
      items.forEach(function(item) {
        if (currentChunk.length && currentHeight + item.minHeight > capacity) {
          pages.push(currentChunk);
          currentChunk = [];
          currentHeight = 0;
        }
        currentChunk.push(item);
        currentHeight += item.minHeight;
      });
      if (currentChunk.length) pages.push(currentChunk);
      return pages;
    }
    if (!dutiesOnCommitteePage) {
      // Keep the requested section order. When both sections fit, put them together
      // on one page; otherwise paginate the reserve section before the floor section.
      if (reserveItems.length && floorItems.length && dutyReserveMm <= pageBodyCapacityMm) {
        combinedDutyOnlyPage = true;
      } else {
        if (reserveItems.length) reserveOnlyPages = splitDutyItems(reserveItems,reserveHeaderReserveMm);
        if (floorItems.length) floorOnlyPages = splitDutyItems(floorItems,floorHeaderReserveMm);
      }
    }

    function headerHtml() {
      return '<header class="official-header sig-official-header">' +
        '<div class="header-right" dir="rtl"' + editAttr('header') + '><span class="sig-header-line">' + esc(preview ? preview.country : 'سلطنة عُمان') + '</span>' +
        '<span class="sig-header-line">' + esc(preview ? preview.ministry : 'وزارة التعليم') + '</span>' +
        '<span class="sig-school-name">' + esc(preview ? preview.school : 'مدرسة أبو دجانة الأنصاري للبنين') + ' ' +
        '<bdi class="sig-school-range" dir="ltr" lang="en" style="direction:ltr;unicode-bidi:bidi-override">' + esc(preview ? preview.range : '(9-12)') + '</bdi></span></div>' +
        '<div class="header-center"' + editAttr('header') + '><h1>' + esc(preview ? title : (title || 'كشف التوقيع على المراقبة')) + '</h1>' +
        (periodHeading ? '<div class="sig-period-heading">' + esc(periodHeading) + '</div>' : '') +
        '</div><div class="header-left" dir="rtl"' + editAttr('header') + '><div class="sig-term-line">' + esc(preview ? preview.term : termLabel()) + '</div>' +
        '<div class="sig-date-line">اليوم: ' + esc(model.day) + ' <span class="sig-date-separator">|</span> التاريخ: ' +
        '<bdi dir="ltr" class="sig-date-value">' + esc(displayDate(date)) + '</bdi></div></div>' +
        '<div class="sig-double-rule"><span></span><span></span></div></header>';
    }

    function reserveSectionHtml(items,heights) {
      if (!items.length) return '';
      var groups = new Map();
      items.forEach(function(item,index) {
        var key = String(item.periodId || 'default');
        if (!groups.has(key)) groups.set(key,{label:val(item.periodLabel),order:Number(item.periodOrder || 1),items:[]});
        groups.get(key).items.push({item:item,height:heights[index] || item.minHeight});
      });
      var multiplePeriods = groups.size > 1 || items.some(function(item) { return item.showPeriodLabel === true; });
      var sections = Array.from(groups.values()).map(function(group) {
        var rows = group.items.map(function(entry,index) {
          var item = entry.item, rowHeight = entry.height;
          return '<tr class="floor-duty-row reserve-duty-row" style="height:' + rowHeight.toFixed(1) +
            'mm;min-height:' + rowHeight.toFixed(1) + 'mm;--sig-duty-row-height:' + rowHeight.toFixed(1) + 'mm" data-reserve-row-height-mm="' +
            rowHeight.toFixed(1) + '"><td class="floor-index"><bdi dir="ltr">' + (item.serial || (index + 1)) +
            '</bdi></td><td class="floor-name"' + editAttr('reserve',item.previewIndex) + '>' + esc(item.name) +
            '</td><td class="floor-signature"></td></tr>';
        }).join('');
        var title = multiplePeriods && group.label
          ? 'الاحتياط — ' + group.label : 'الاحتياط';
        var gridColumn = multiplePeriods ? ' style="grid-column:' + (group.order === 2 ? '2' : '1') + '"' : '';
        return '<section class="floor-duty-section reserve-duty-section"' + gridColumn + '><div class="floor-duty-title">' + esc(title) + '</div>' +
          '<table class="os-table floor-duty-table reserve-duty-table" dir="rtl"><colgroup>' +
          '<col style="width:8%"><col style="width:68%"><col style="width:24%"></colgroup>' +
          '<thead><tr><th>م</th><th>اسم المعلم</th><th>التوقيع</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></section>';
      }).join('');
      return multiplePeriods
        ? '<div class="reserve-duty-columns" dir="rtl" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2mm;direction:rtl;align-items:start">' + sections + '</div>'
        : sections;
    }

    function floorSectionHtml(items, heights) {
      if (!items.length) return '';
      var rows = items.map(function(item, index) {
        var rowHeight = heights[index] || item.minHeight;
        return '<tr class="floor-duty-row" style="height:' + rowHeight.toFixed(1) +
          'mm;min-height:' + rowHeight.toFixed(1) + 'mm;--sig-duty-row-height:' + rowHeight.toFixed(1) + 'mm" data-floor-row-height-mm="' +
          rowHeight.toFixed(1) + '"><td class="floor-index"><bdi dir="ltr">' + item.serial +
          '</bdi></td><td class="floor-name"' + editAttr('floor',item.previewIndex) + '>' + esc(item.name) +
          '</td><td class="floor-signature"></td></tr>';
      }).join('');
      return '<section class="floor-duty-section floor-monitor-duty-section"><div class="floor-duty-title">مراقب الدور</div>' +
        '<table class="os-table floor-duty-table reserve-duty-table" dir="rtl"><colgroup>' +
        '<col style="width:8%"><col style="width:68%"><col style="width:24%"></colgroup>' +
        '<thead><tr><th>م</th><th>اسم مراقب الدور</th><th>التوقيع</th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table></section>';
    }

    function renderPage(pageRows,pageReserves,pageReserveHeights,pageFloors,pageFloorHeights,pageIndex,pageCount,floorOnly) {
      var rowHeightTotal = pageRows.reduce(function(total,item) { return total + item.height; },0);
      var averageRowHeight = pageRows.length ? rowHeightTotal / pageRows.length : 0;
      var reserveHeightTotal = pageReserveHeights.reduce(function(total,height) { return total + height; },0);
      var averageReserveHeight = pageReserveHeights.length ? reserveHeightTotal / pageReserveHeights.length : 0;
      var floorHeightTotal = pageFloorHeights.reduce(function(total,height) { return total + height; },0);
      var averageFloorHeight = pageFloorHeights.length ? floorHeightTotal / pageFloorHeights.length : 0;
      var body = pageRows.map(function(item,index) {
        var record = item.record;
        var firstName = val(record.inv1Name) || (preview ? '' : '—');
        var hasSecondMonitor = Number(record.requiredMonitorCount || 2) > 1;
        var secondName = val(record.inv2Name) || (preview ? '' : '—');
        var names = hasSecondMonitor ? [firstName,secondName] : [firstName];
        var nameMarkup = names.map(function(name,nameIndex) {
          var monitorLabel = nameIndex === 0 ? 'المراقب الأول: ' : 'المراقب الثاني: ';
          var rowClass = hasSecondMonitor ? 'split-row' : 'sig-single-row';
          return '<div class="' + rowClass + '"' + editAttr(item.kind + (nameIndex === 0 ? '1' : '2'),record.previewIndex) + ' aria-label="' + monitorLabel + esc(name) + '">' +
            esc(name) + '</div>';
        }).join('');
        var signatureMarkup = names.map(function(name,nameIndex) {
          var monitorLabel = nameIndex === 0 ? 'توقيع المراقب الأول:' : 'توقيع المراقب الثاني:';
          var rowClass = hasSecondMonitor ? 'split-row' : 'sig-single-row sig-single-signature';
          return '<div class="' + rowClass + '" role="img" aria-label="' + monitorLabel + '"></div>';
        }).join('');
        var rowClassName = ((pageIndex + index) % 2) ? 'sig-row-even' : 'sig-row-odd';
        var heightStyle = '--sig-row-height:' + item.height.toFixed(1) + 'mm;height:auto;min-height:' +
          item.height.toFixed(1) + 'mm';
        if (item.kind === 'special') {
          return '<tr class="special-signature-row ' + rowClassName + '" data-signature-row-height-mm="' +
            item.height.toFixed(1) + '" style="' + heightStyle + '">' +
            '<td class="sig-special-label" colspan="3"' + editAttr('special',record.previewIndex) + '>' + esc(preview ? record.committeeNum : 'اللجنة الخاصة') + '</td>' +
            '<td class="sig-invigilators">' + nameMarkup + '</td><td class="sig-signatures">' +
            signatureMarkup + '</td></tr>';
        }
        return '<tr class="sig-committee-row ' + rowClassName + '" data-signature-row-height-mm="' +
          item.height.toFixed(1) + '" style="' + heightStyle + '">' +
          '<td class="sig-committee"' + editAttr('committee',record.previewIndex) + '>' + (preview && !record.committeeNum ? '' : 'لجنة رقم ') + '<bdi dir="ltr" lang="en">' +
          esc(record.committeeNum) + '</bdi></td>' +
          '<td class="sig-grade"' + editAttr('committee',record.previewIndex) + '>' + signatureGradeHtml(record) + '</td>' +
          '<td class="sig-subject"' + editAttr('committee',record.previewIndex) + '>' + esc(record.subject || (preview ? '' : '—')) + '</td>' +
          '<td class="sig-invigilators">' + nameMarkup + '</td><td class="sig-signatures">' +
          signatureMarkup + '</td></tr>';
      }).join('');

      var pageBody = '<section class="os-page' + (floorOnly ? ' os-floor-only-page' : '') +
        '" data-signature-page-index="' + (pageIndex + 1) + '" data-signature-page-count="' + pageCount +
        '" data-signature-row-height-mm="' + averageRowHeight.toFixed(1) +
        '" data-signature-row-max-height-mm="' + (pageRows.length ? Math.max.apply(null,pageRows.map(function(item) { return item.height; })).toFixed(1) : '0') +
        '" data-reserve-row-height-mm="' + averageReserveHeight.toFixed(1) +
        '" data-floor-row-height-mm="' + averageFloorHeight.toFixed(1) +
        '" data-committee-count="' + pageRows.filter(function(item) { return item.kind === 'committee'; }).length +
        '" data-reserve-count="' + pageReserves.length + '" data-floor-count="' + pageFloors.length +
        '" style="--sig-row-height:' + averageRowHeight.toFixed(1) +
        'mm;--sig-floor-row-height:' + averageFloorHeight.toFixed(1) + 'mm;height:279mm;min-height:279mm;max-height:279mm">' +
        headerHtml();
      if (!floorOnly) {
        pageBody += '<table class="os-table sig-signature-table" dir="rtl"><colgroup>' +
          '<col style="width:15%"><col style="width:9%"><col style="width:16%">' +
          '<col style="width:34%"><col style="width:26%"></colgroup><thead><tr>' +
          '<th>رقم اللجنة</th><th>الصف</th><th>المادة</th><th>أسماء المراقبين</th><th>التوقيع</th>' +
          '</tr></thead><tbody>' + body + '</tbody></table>';
      }
      var dutySections = reserveSectionHtml(pageReserves,pageReserveHeights) +
        floorSectionHtml(pageFloors,pageFloorHeights);
      if (dutySections) {
        pageBody += '<div class="signature-duty-grid" dir="rtl">' + dutySections + '</div>';
      }
      pageBody += '</section>';
      return pageBody;
    }

    var renderedPages = [];
    var totalPages = committeePages.length +
      (dutiesOnCommitteePage ? 0 : (combinedDutyOnlyPage ? 1 : reserveOnlyPages.length + floorOnlyPages.length));
    committeePages.forEach(function(pageRows,pageIndex) {
      var isLastCommitteePage = pageIndex === committeePages.length - 1;
      var pageReserves = isLastCommitteePage && dutiesOnCommitteePage ? reserveItems : [];
      var pageFloors = isLastCommitteePage && dutiesOnCommitteePage ? floorItems : [];
      // The lists are parallel columns; keep each measured row height without stretching.
      var reserveHeights = pageReserves.map(function(item) { return item.minHeight; });
      var floorHeights = pageFloors.map(function(item) { return item.minHeight; });
      renderedPages.push(renderPage(pageRows,pageReserves,reserveHeights,pageFloors,floorHeights,
        renderedPages.length,totalPages,false));
    });
    if (combinedDutyOnlyPage) {
      var reserveOnlyHeights = reserveItems.map(function(item) { return item.minHeight; });
      var floorOnlyHeights = floorItems.map(function(item) { return item.minHeight; });
      renderedPages.push(renderPage([],reserveItems,reserveOnlyHeights,floorItems,floorOnlyHeights,
        renderedPages.length,totalPages,true));
    } else {
      reserveOnlyPages.forEach(function(pageReserves) {
        var heights = pageReserves.map(function(item) { return item.minHeight; });
        renderedPages.push(renderPage([],pageReserves,heights,[],[],
          renderedPages.length,totalPages,true));
      });
      floorOnlyPages.forEach(function(pageFloors) {
        var heights = pageFloors.map(function(item) { return item.minHeight; });
        renderedPages.push(renderPage([],[],[],pageFloors,heights,
          renderedPages.length,totalPages,true));
      });
    }
    return renderedPages.join('');
  }
  // Kept as a no-op compatibility hook; the daily sheet no longer prints approval blocks.
  function approvalHtml() { return ''; }
  function signatureHtml(dateFilter, collectPreview) {
    var hasExplicitDateFilter = Array.isArray(dateFilter) ? dateFilter.length > 0 : !!dateFilter;
    var dates = Array.isArray(dateFilter) ? dateFilter.slice() :
      (dateFilter ? [dateKey(dateFilter)] : []);
    if (!dates.length) dates = uniqueDates(activeRecords());
    // A selected date/range is authoritative for every sheet, including special
    // appointments. Only the unfiltered all-days report discovers extra dates
    // from saved special-committee assignments.
    if (!hasExplicitDateFilter) {
      dates = Array.from(new Set(dates.concat(specialCommitteeRecords().map(function(record) {
        return dateKey(record.date);
      })))).sort();
    } else {
      dates = Array.from(new Set(dates)).sort();
    }
    var output = [];
    dates.forEach(function(date) {
      if (!dateParts(date)) return;
      [
        {scope:'core',title:'كشف التوقيع على المراقبة'},
        {scope:'grade12',title:'كشف التوقيع على المراقبة — الصف الثاني عشر'}
      ].forEach(function(entry) {
        var periods = signaturePeriods(date,entry.scope);
        var periodModels = periods.map(function(period) {
          return {period:period,model:signatureModel(date,entry.scope,period.id,!!collectPreview)};
        });
        periodModels.forEach(function(entryModel) {
          var period = entryModel.period, model = entryModel.model;
          // Each period page prints only its own reserve and floor-monitor names.
          // The page header identifies the period; the two list headings stay concise.
          if (!model.rows.length && !model.specialRows.length &&
              !model.reserveTeachers.length && !model.floorMonitors.length) return;
          if (collectPreview) collectPreview(date,entry.scope,entry.title,period.id,period.label,model);
          else output.push(signaturePages(date,entry.scope,entry.title,period.id,period.label));
        });
        // Preserve a genuine special-duty sheet if a saved special appointment
        // exists without an ordinary exam period for the selected scope.
        if (!periods.length && entry.scope !== 'grade12') {
          var model = signatureModel(date,entry.scope,undefined,!!collectPreview);
          if (model.specialRows.length || model.reserveTeachers.some(function(item){return val(item.name) && val(item.name)!=='—';}) || model.floorMonitors.some(function(item){return val(item.name) && val(item.name)!=='—';})) {
            if (collectPreview) collectPreview(date,entry.scope,entry.title,undefined,'',model);
            else output.push(signaturePages(date,entry.scope,entry.title,undefined,''));
          }
        }
      });
    });
    return output.join('');
  }


  function signatureWordHtml(sourceHtml) {
    var host = document.createElement('div');
    host.innerHTML = String(sourceHtml || '');
    function makeTable(className) {
      var table = document.createElement('table');
      table.className = className;
      table.setAttribute('dir','rtl');
      table.setAttribute('width','100%');
      table.setAttribute('cellpadding','0');
      table.setAttribute('cellspacing','0');
      table.style.cssText = 'width:100%;border-collapse:collapse;table-layout:fixed;direction:rtl;';
      var body = document.createElement('tbody');
      var row = document.createElement('tr');
      table.appendChild(body); body.appendChild(row);
      return { table:table, row:row };
    }
    function makeCell(node, width, extraStyle) {
      var cell = document.createElement('td');
      cell.setAttribute('valign','top');
      cell.style.cssText = 'width:' + width + ';vertical-align:top;padding:0;' + (extraStyle || '');
      if (node) cell.appendChild(node);
      return cell;
    }
    function replaceNode(oldNode,newNode) {
      if (oldNode && oldNode.parentNode) oldNode.parentNode.replaceChild(newNode,oldNode);
    }
    Array.from(host.querySelectorAll('.reserve-duty-columns')).forEach(function(container) {
      var columns = [null,null];
      Array.from(container.children).forEach(function(child) {
        var match = String(child.style && child.style.gridColumn || '').match(/[12]/);
        var slot = match ? Number(match[0]) - 1 : (columns[0] ? 1 : 0);
        if (columns[slot]) slot = columns[1-slot] ? 1 : 1-slot;
        columns[slot] = child;
        if (child.style) child.style.removeProperty('grid-column');
      });
      var built = makeTable('reserve-duty-columns sig-word-columns');
      built.row.appendChild(makeCell(columns[0],'50%','padding-left:1mm;'));
      built.row.appendChild(makeCell(columns[1],'50%','padding-right:1mm;'));
      replaceNode(container,built.table);
    });
    Array.from(host.querySelectorAll('.signature-duty-grid')).forEach(function(container) {
      var children = Array.from(container.children);
      var reserve = children.find(function(child) {
        return child.classList.contains('reserve-duty-section') || child.classList.contains('reserve-duty-columns');
      }) || null;
      var floor = children.find(function(child) {
        return child.classList.contains('floor-monitor-duty-section');
      }) || null;
      var other = children.filter(function(child) { return child !== reserve && child !== floor; });
      if (!reserve && other.length) reserve = other.shift();
      if (!floor && other.length) floor = other.shift();
      var built = makeTable('signature-duty-grid sig-word-duty-grid');
      built.row.appendChild(makeCell(reserve,'50%','padding-left:1mm;'));
      built.row.appendChild(makeCell(floor,'50%','padding-right:1mm;'));
      replaceNode(container,built.table);
    });
    Array.from(host.querySelectorAll('.sig-official-header')).forEach(function(header) {
      var right = header.querySelector('.header-right');
      var center = header.querySelector('.header-center');
      var left = header.querySelector('.header-left');
      var rule = header.querySelector('.sig-double-rule');
      var built = makeTable('official-header sig-official-header sig-word-header');
      // Match the final PDF header proportions and typography (right / center / left).
      built.table.style.cssText += 'height:31mm;border:0;margin:0;';
      built.row.style.height = '30mm';
      built.row.appendChild(makeCell(right,'34%','text-align:right;padding-left:1mm;vertical-align:middle;'));
      built.row.appendChild(makeCell(center,'37%','text-align:center;padding:0 1mm;vertical-align:middle;'));
      built.row.appendChild(makeCell(left,'29%','text-align:right;padding-right:.4mm;vertical-align:middle;'));
      // Render the PDF's two-color underline as a real Word table row, not absolute positioning.
      if (rule) {
        var ruleRow = document.createElement('tr');
        ruleRow.style.height = '.93mm';
        var ruleCell = document.createElement('td');
        ruleCell.colSpan = 3;
        ruleCell.style.cssText = 'height:.93mm;padding:0;border:0;line-height:0;';
        rule.style.cssText += ';position:static!important;display:block!important;width:100%!important;height:.93mm!important;line-height:0!important;';
        var ruleLines = rule.querySelectorAll('span');
        if (ruleLines[0]) ruleLines[0].style.cssText += ';display:block!important;width:100%!important;height:.58mm!important;background:#1B365D!important;';
        if (ruleLines[1]) ruleLines[1].style.cssText += ';display:block!important;width:100%!important;height:.26mm!important;margin-top:.09mm!important;background:#A9863C!important;';
        ruleCell.appendChild(rule);
        ruleRow.appendChild(ruleCell);
        built.table.querySelector('tbody').appendChild(ruleRow);
      }
      replaceNode(header,built.table);
    });
    Array.from(host.querySelectorAll('bdi')).forEach(function(node) {
      var span = document.createElement('span');
      Array.from(node.attributes).forEach(function(attribute) { span.setAttribute(attribute.name,attribute.value); });
      span.innerHTML = node.innerHTML;
      span.style.cssText += ';unicode-bidi:bidi-override;white-space:nowrap;';
      replaceNode(node,span);
    });
    // Translate CSS custom-property heights to explicit millimetres for Word's HTML importer.
    Array.from(host.querySelectorAll('.sig-signature-table tr[data-signature-row-height-mm]')).forEach(function(row) {
      var rowHeight = Number(row.getAttribute('data-signature-row-height-mm') || 0);
      if (!(rowHeight > 0)) return;
      var splitHeight = rowHeight / 2;
      Array.from(row.querySelectorAll('.split-row')).forEach(function(cell) {
        cell.style.height = splitHeight.toFixed(2) + 'mm';
        cell.style.minHeight = splitHeight.toFixed(2) + 'mm';
      });
      Array.from(row.querySelectorAll('.sig-single-row')).forEach(function(cell) {
        cell.style.height = rowHeight.toFixed(2) + 'mm';
        cell.style.minHeight = rowHeight.toFixed(2) + 'mm';
      });
      row.style.height = rowHeight.toFixed(2) + 'mm';
      row.style.minHeight = rowHeight.toFixed(2) + 'mm';
    });
    // Preserve blank signature cells when Word imports HTML; empty block elements may otherwise collapse.
    Array.from(host.querySelectorAll('.sig-signatures .split-row,.sig-signatures .sig-single-row,.floor-duty-table .floor-signature')).forEach(function(node) {
      if (!String(node.textContent || '').trim()) node.innerHTML = '&nbsp;';
    });
    var pages = Array.from(host.querySelectorAll('.os-page'));
    pages.forEach(function(page,index) {
      page.style.height = '279mm';
      page.style.minHeight = '279mm';
      page.style.maxHeight = 'none';
      page.style.width = '100%';
      page.style.overflow = 'visible';
      page.style.pageBreakAfter = index < pages.length - 1 ? 'always' : 'auto';
      page.style.msoPageBreakAfter = index < pages.length - 1 ? 'always' : 'auto';
    });
    Array.from(host.querySelectorAll('.sig-signature-table tbody tr,.floor-duty-table tbody tr')).forEach(function(row) {
      row.style.msoHeightRule = 'at-least';
      row.style.pageBreakInside = 'avoid';
    });
    return host.innerHTML;
  }

  function buildSignatureWordHtml(reportHtml) {
    var title = officialDocumentTitle('signature');
    var marginParts = String(pageMarginFor('signature')).trim().split(/\s+/);
    var verticalMargin = marginParts[0] || '9mm';
    var horizontalMargin = marginParts[1] || verticalMargin;
    var content = signatureWordHtml(reportHtml);
    var wordOverrides = [
      'body.exam-official-print-mode{margin:0!important;padding:0!important;background:#fff!important;direction:rtl;}',
      '#' + ROOT_ID + '{display:block!important;width:100%!important;margin:0!important;padding:0!important;direction:rtl!important;background:#fff!important;}',

      '#' + ROOT_ID + ' .os-page{display:block!important;width:190mm!important;height:279mm!important;min-height:279mm!important;max-height:279mm!important;margin:0!important;padding:0!important;overflow:visible!important;page-break-inside:avoid;mso-page-break-inside:avoid;}',
      '#' + ROOT_ID + ' .os-page:not(:last-child){page-break-after:always;mso-page-break-after:always;}',
      '#' + ROOT_ID + ' .os-page table.sig-word-header{display:table!important;width:100%!important;height:31mm!important;position:relative!important;table-layout:fixed!important;border-collapse:collapse!important;border:0!important;margin:0!important;direction:rtl!important;background:#fff!important;}',
      '#' + ROOT_ID + ' .os-page table.sig-word-header>tbody>tr:first-child{height:30mm!important;}',
      '#' + ROOT_ID + ' .os-page table.sig-word-header>tbody>tr:last-child{height:.93mm!important;}',
      '#' + ROOT_ID + ' .os-page table.sig-word-header .sig-double-rule{position:static!important;display:block!important;width:100%!important;height:.93mm!important;line-height:0!important;}',
      '#' + ROOT_ID + ' .os-page table.sig-word-header .sig-double-rule span{display:block!important;width:100%!important;}',
      '#' + ROOT_ID + ' .os-page table.sig-word-header .sig-double-rule span:first-child{height:.58mm!important;background:#1B365D!important;}',
      '#' + ROOT_ID + ' .os-page table.sig-word-header .sig-double-rule span:last-child{height:.26mm!important;margin-top:.09mm!important;background:#A9863C!important;}',
      '#' + ROOT_ID + ' .os-page table.sig-word-header>tbody>tr>td{display:table-cell!important;vertical-align:middle!important;border:0!important;}',
      '#' + ROOT_ID + ' .os-page table.sig-word-header .header-right{display:block!important;width:100%!important;flex:none!important;text-align:right!important;direction:rtl!important;white-space:nowrap!important;padding-left:1mm!important;}',
      '#' + ROOT_ID + ' .os-page table.sig-word-header .header-center{display:block!important;width:100%!important;flex:none!important;min-width:0!important;text-align:center!important;padding:0 1mm!important;border:0!important;background:#fff!important;}',
      '#' + ROOT_ID + ' .os-page table.sig-word-header .header-left{display:block!important;width:100%!important;flex:none!important;text-align:right!important;direction:rtl!important;padding-right:.4mm!important;white-space:nowrap!important;}',
      '#' + ROOT_ID + ' .os-page table.signature-duty-grid,#' + ROOT_ID + ' .os-page table.reserve-duty-columns{display:table!important;width:100%!important;table-layout:fixed!important;border-collapse:separate!important;border-spacing:2mm 0!important;direction:rtl!important;margin:2.5mm 0 0!important;}',
      '#' + ROOT_ID + ' .os-page table.signature-duty-grid>tbody>tr>td,#' + ROOT_ID + ' .os-page table.reserve-duty-columns>tbody>tr>td{display:table-cell!important;width:50%!important;vertical-align:top!important;padding:0!important;}',
      '#' + ROOT_ID + ' .os-page .floor-duty-section{display:block!important;width:100%!important;min-width:0!important;margin:0!important;break-inside:avoid!important;page-break-inside:avoid!important;}',
      '#' + ROOT_ID + ' .os-page .floor-duty-title{display:block!important;height:7mm!important;min-height:7mm!important;max-height:7mm!important;line-height:5mm!important;margin:0!important;padding:1mm 3.7mm!important;border:0!important;background:#2B4C7E!important;color:#FFFFFF!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:11pt!important;font-weight:700!important;text-align:center!important;}',
      '#' + ROOT_ID + ' .os-page .floor-duty-table{display:table!important;width:100%!important;table-layout:fixed!important;border-collapse:collapse!important;margin:0!important;}',
      '#' + ROOT_ID + ' .os-page .floor-duty-table th{height:7.2mm!important;padding:1px 3px!important;border:1px solid #CBD5E1!important;background:#E8EEF5!important;color:#1B365D!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:10.6pt!important;font-weight:700!important;text-align:center!important;line-height:1.15!important;}',
      '#' + ROOT_ID + ' .os-page .floor-duty-table td{height:var(--sig-duty-row-height,8.9mm)!important;padding:.5mm 1mm!important;border:1px solid #CBD5E1!important;vertical-align:middle!important;box-sizing:border-box!important;}',
      '#' + ROOT_ID + ' .os-page .sig-invigilators .split-row,#' + ROOT_ID + ' .os-page .sig-signatures .split-row{display:block!important;line-height:1.15!important;padding:.5mm 1mm!important;white-space:normal!important;overflow:visible!important;overflow-wrap:anywhere!important;word-break:normal!important;text-align:right!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:12.2pt!important;font-weight:600!important;color:#0F172A!important;box-sizing:border-box!important;}',
      '#' + ROOT_ID + ' .os-page .sig-invigilators .sig-single-row,#' + ROOT_ID + ' .os-page .sig-signatures .sig-single-row{display:block!important;line-height:1.15!important;padding:.7mm 2mm!important;white-space:normal!important;overflow:visible!important;overflow-wrap:anywhere!important;text-align:right!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:12.2pt!important;font-weight:600!important;color:#0F172A!important;box-sizing:border-box!important;}',

      '#' + ROOT_ID + ' .sig-grade-pair,#' + ROOT_ID + ' .sig-grade-pair span{direction:ltr!important;unicode-bidi:bidi-override!important;white-space:nowrap!important;}',
      '#' + ROOT_ID + ' .sig-date-value{direction:ltr!important;unicode-bidi:bidi-override!important;white-space:nowrap!important;}',


    ].join('');
    var pageStyle = '<style>@page Section1{size:A4 portrait;margin:' + verticalMargin + ' ' +
      horizontalMargin + ';mso-page-orientation:portrait;}div.Section1{page:Section1;}</style>';
    return '<!DOCTYPE html><html lang="ar" dir="rtl" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head>' +
      '<meta http-equiv="Content-Type" content="text/html; charset=utf-8"><meta charset="utf-8"><title>' + esc(title) + '</title>' +
      '<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom><w:DoNotOptimizeForBrowser/><w:Compatibility><w:BreakWrappedTables/><w:SnapToGridInCell/><w:UseAsianBreakRules/></w:Compatibility></w:WordDocument></xml><![endif]-->' +
      '<style>' + printCss() + wordOverrides + '</style>' + pageStyle + '</head><body class="exam-official-print-mode" dir="rtl"><div class="Section1"><main id="' +
      ROOT_ID + '" class="official-print-root" dir="rtl">' + content + '</main></div></body></html>';
  }

  function wordCrc32(bytes) {
    var crc = 0xFFFFFFFF;
    for (var i=0; i<bytes.length; i++) {
      crc ^= bytes[i];
      for (var bit=0; bit<8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function joinWordBytes(parts) {
    var length = parts.reduce(function(total,part) { return total + part.length; },0);
    var output = new Uint8Array(length), offset = 0;
    parts.forEach(function(part) { output.set(part,offset); offset += part.length; });
    return output;
  }
  function zipWordParts(entries) {
    var encoder = new TextEncoder(), localParts = [], centralParts = [], offset = 0;
    entries.forEach(function(entry) {
      var name = encoder.encode(entry.name), data = encoder.encode(entry.content), crc = wordCrc32(data);
      var local = new Uint8Array(30 + name.length), localView = new DataView(local.buffer);
      localView.setUint32(0,0x04034b50,true); localView.setUint16(4,20,true);
      localView.setUint16(6,0x0800,true); localView.setUint16(8,0,true);
      localView.setUint16(10,0,true); localView.setUint16(12,33,true);
      localView.setUint32(14,crc,true); localView.setUint32(18,data.length,true);
      localView.setUint32(22,data.length,true); localView.setUint16(26,name.length,true);
      localView.setUint16(28,0,true); local.set(name,30); localParts.push(local,data);
      var central = new Uint8Array(46 + name.length), centralView = new DataView(central.buffer);
      centralView.setUint32(0,0x02014b50,true); centralView.setUint16(4,20,true);
      centralView.setUint16(6,20,true); centralView.setUint16(8,0x0800,true);
      centralView.setUint16(10,0,true); centralView.setUint16(12,0,true);
      centralView.setUint16(14,33,true); centralView.setUint32(16,crc,true);
      centralView.setUint32(20,data.length,true); centralView.setUint32(24,data.length,true);
      centralView.setUint16(28,name.length,true); centralView.setUint16(30,0,true);
      centralView.setUint16(32,0,true); centralView.setUint16(34,0,true);
      centralView.setUint16(36,0,true); centralView.setUint32(38,0,true);
      centralView.setUint32(42,offset,true); central.set(name,46); centralParts.push(central);
      offset += local.length + data.length;
    });
    var directory = joinWordBytes(centralParts), localData = joinWordBytes(localParts);
    var end = new Uint8Array(22), view = new DataView(end.buffer);
    view.setUint32(0,0x06054b50,true); view.setUint16(4,0,true); view.setUint16(6,0,true);
    view.setUint16(8,entries.length,true); view.setUint16(10,entries.length,true);
    view.setUint32(12,directory.length,true); view.setUint32(16,localData.length,true);
    view.setUint16(20,0,true);
    return joinWordBytes([localData,directory,end]);
  }

  // Build the daily signature report as native WordprocessingML tables.
  // Word's HTML altChunk importer does not preserve the browser print CSS, so
  // the DOCX must carry widths, fills, borders, RTL direction and row heights
  // in the document XML itself.
  function signatureWordXmlEscape(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' }[character];
    });
  }
  function signatureWordTwips(mm) {
    return Math.max(0, Math.round(Number(mm || 0) * 56.6929133858));
  }
  function signatureWordRun(text, options) {
    options = options || {};
    var font = options.font || 'Noto Sans Arabic';
    var complexFont = options.complexFont || 'Tahoma';
    var size = Math.max(12, Math.round(Number(options.size || 11.5) * 2));
    var properties = '<w:rFonts w:ascii="' + font + '" w:hAnsi="' + font +
      '" w:eastAsia="' + font + '" w:cs="' + complexFont + '"/>';
    if (options.bold) properties += '<w:b/><w:bCs/>';
    if (options.color) properties += '<w:color w:val="' + options.color + '"/>';
    properties += '<w:sz w:val="' + size + '"/><w:szCs w:val="' + size + '"/>';
    if (options.rtl === false) properties += '<w:rtl w:val="0"/>';
    else properties += '<w:rtl/>';
    properties += '<w:lang w:val="ar-OM" w:eastAsia="ar-OM" w:bidi="ar-OM"/>';
    return '<w:r><w:rPr>' + properties + '</w:rPr><w:t xml:space="preserve">' +
      signatureWordXmlEscape(text) + '</w:t></w:r>';
  }
  function signatureWordParagraph(runs, options) {
    options = options || {};
    var align = options.align || 'right';
    var spacing = options.lineSpacing || 260;
    var pPr = '';
    if (options.borders) pPr += '<w:pBdr>' + options.borders + '</w:pBdr>';
    if (options.shading) pPr += '<w:shd w:val="clear" w:color="auto" w:fill="' + options.shading + '"/>';
    pPr += '<w:spacing w:before="' + (options.before || 0) + '" w:after="' +
      (options.after || 0) + '" w:line="' + spacing + '" w:lineRule="exact"/>';
    if (options.indent) pPr += '<w:ind w:left="' + options.indent + '" w:right="' + options.indent + '"/>';
    pPr += '<w:jc w:val="' + align + '"/>';
    if (options.rtl !== false) pPr += '<w:bidi/>';
    var content = Array.isArray(runs) ? runs.join('') : signatureWordRun(runs == null ? '' : runs, options);
    if (!content) content = signatureWordRun('', options);
    return '<w:p><w:pPr>' + pPr + '</w:pPr>' + content + '</w:p>';
  }
  function signatureWordCell(content, width, options) {
    options = options || {};
    var properties = '<w:tcW w:w="' + Math.max(1, Math.round(width)) + '" w:type="dxa"/>';
    if (options.gridSpan) properties += '<w:gridSpan w:val="' + options.gridSpan + '"/>';
    if (options.borders) properties += '<w:tcBorders>' + options.borders + '</w:tcBorders>';
    if (options.shading) properties += '<w:shd w:val="clear" w:color="auto" w:fill="' + options.shading + '"/>';
    if (options.margins) {
      properties += '<w:tcMar><w:top w:w="' + (options.margins.top || 0) +
        '" w:type="dxa"/><w:start w:w="' + (options.margins.start || 0) +
        '" w:type="dxa"/><w:bottom w:w="' + (options.margins.bottom || 0) +
        '" w:type="dxa"/><w:end w:w="' + (options.margins.end || 0) +
        '" w:type="dxa"/></w:tcMar>';
    }
    properties += '<w:vAlign w:val="' + (options.vAlign || 'center') + '"/>';
    var body = content || signatureWordParagraph('', { size:8, lineSpacing:180, align:'center' });
    return '<w:tc><w:tcPr>' + properties + '</w:tcPr>' + body + '</w:tc>';
  }
  function signatureWordRow(cells, heightTwips, exact) {
    var properties = '<w:cantSplit/>';
    if (heightTwips > 0) properties += '<w:trHeight w:val="' + Math.round(heightTwips) +
      '" w:hRule="' + (exact ? 'exact' : 'atLeast') + '"/>';
    return '<w:tr><w:trPr>' + properties + '</w:trPr>' + cells.join('') + '</w:tr>';
  }
  function signatureWordTable(widths, rows, options) {
    options = options || {};
    var total = widths.reduce(function (sum, width) { return sum + width; }, 0);
    var borders = options.borders === false
      ? '<w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/>'
      : '<w:top w:val="single" w:sz="' + (options.outerSize || 8) + '" w:color="' + (options.outerColor || '1B365D') + '"/>' +
        '<w:left w:val="single" w:sz="' + (options.outerSize || 8) + '" w:color="' + (options.outerColor || '1B365D') + '"/>' +
        '<w:bottom w:val="single" w:sz="' + (options.outerSize || 8) + '" w:color="' + (options.outerColor || '1B365D') + '"/>' +
        '<w:right w:val="single" w:sz="' + (options.outerSize || 8) + '" w:color="' + (options.outerColor || '1B365D') + '"/>' +
        '<w:insideH w:val="single" w:sz="' + (options.innerSize || 6) + '" w:color="' + (options.innerColor || 'CBD5E1') + '"/>' +
        '<w:insideV w:val="single" w:sz="' + (options.innerSize || 6) + '" w:color="' + (options.innerColor || 'CBD5E1') + '"/>';
    var tablePr = '<w:bidiVisual/><w:tblW w:w="' + total + '" w:type="dxa"/>';
    if (options.align) tablePr += '<w:jc w:val="' + options.align + '"/>';
    tablePr += '<w:tblLayout w:type="fixed"/><w:tblBorders>' + borders + '</w:tblBorders>';
    if (options.cellMargins) {
      tablePr += '<w:tblCellMar><w:top w:w="' + (options.cellMargins.top || 0) +
        '" w:type="dxa"/><w:start w:w="' + (options.cellMargins.start || 0) +
        '" w:type="dxa"/><w:bottom w:w="' + (options.cellMargins.bottom || 0) +
        '" w:type="dxa"/><w:end w:w="' + (options.cellMargins.end || 0) +
        '" w:type="dxa"/></w:tblCellMar>';
    }
    var grid = widths.map(function (width) {
      return '<w:gridCol w:w="' + Math.round(width) + '"/>';
    }).join('');
    return '<w:tbl><w:tblPr>' + tablePr + '</w:tblPr><w:tblGrid>' + grid +
      '</w:tblGrid>' + rows.join('') + '</w:tbl>';
  }
  function signatureWordText(node) {
    return String(node && node.textContent || '').replace(/\s+/g, ' ').trim();
  }
  function signatureWordRowsFromCell(cell) {
    if (!cell) return [];
    var lines = Array.from(cell.querySelectorAll('.split-row,.sig-single-row'));
    if (lines.length) return lines.map(signatureWordText);
    var text = signatureWordText(cell);
    return text ? [text] : [''];
  }
  function signatureWordPBorder(color, size) {
    return '<w:bottom w:val="single" w:sz="' + (size || 5) + '" w:space="0" w:color="' +
      (color || '94A3B8') + '"/>';
  }
  function signatureWordTextCell(node, width, options) {
    options = options || {};
    var lines = signatureWordRowsFromCell(node);
    var paragraphs = lines.map(function (line, index) {
      var pOptions = {
        size:options.size || 11.8,
        bold:!!options.bold,
        color:options.color || '0F172A',
        align:options.align || 'center',
        rtl:options.rtl !== false,
        lineSpacing:options.lineSpacing || 260,
        font:options.font || 'Noto Sans Arabic',
        complexFont:options.complexFont || 'Tahoma'
      };
      if (lines.length > 1 && index < lines.length - 1) {
        pOptions.borders = signatureWordPBorder('94A3B8', 5);
      }
      return signatureWordParagraph(line, pOptions);
    }).join('');
    return signatureWordCell(paragraphs, width, {
      shading:options.shading,
      vAlign:'center',
      margins:options.margins || { top:35, bottom:35, start:65, end:65 }
    });
  }
  function signatureWordMainTable(page) {
    var source = page.querySelector('.sig-signature-table');
    if (!source) return '';
    var tableWidth = 10772;
    var widths = [1616, 970, 1724, 3663, 2799];
    var rows = [];
    var headingCells = Array.from(source.querySelectorAll('thead th')).map(function (cell, index) {
      return signatureWordCell(signatureWordParagraph(signatureWordText(cell), {
        size:11.2, bold:true, color:'FFFFFF', align:'center', font:'Noto Kufi Arabic',
        lineSpacing:250, rtl:true
      }), widths[index], {
        shading:'1B365D', vAlign:'center',
        margins:{ top:65, bottom:65, start:35, end:35 },
        borders:'<w:top w:val="single" w:sz="8" w:color="1B365D"/><w:bottom w:val="single" w:sz="8" w:color="1B365D"/><w:left w:val="single" w:sz="5" w:color="CBD5E1"/><w:right w:val="single" w:sz="5" w:color="CBD5E1"/>'
      });
    });
    rows.push(signatureWordRow(headingCells, signatureWordTwips(8), true));
    Array.from(source.querySelectorAll('tbody tr')).forEach(function (row) {
      var height = Number(row.getAttribute('data-signature-row-height-mm') || 14.3);
      var fill = row.classList.contains('sig-row-even') ? 'F4F6FA' : 'FFFFFF';
      var cells = Array.from(row.children);
      if (row.classList.contains('special-signature-row')) {
        var label = cells[0];
        var labelWidth = widths[0] + widths[1] + widths[2];
        var nameCell = cells.find(function (cell) { return cell.classList.contains('sig-invigilators'); });
        var signatureCell = cells.find(function (cell) { return cell.classList.contains('sig-signatures'); });
        var specialLabel = signatureWordCell(signatureWordParagraph(signatureWordText(label), {
          size:10.4, bold:true, color:'6B5014', align:'center', font:'Noto Kufi Arabic', lineSpacing:250
        }), labelWidth, { gridSpan:3, shading:'F6F1E6', vAlign:'center',
          margins:{ top:40, bottom:40, start:45, end:45 } });
        var specialNames = signatureWordTextCell(nameCell, widths[3], {
          size:12.2, align:'right', shading:fill, margins:{ top:20, bottom:20, start:80, end:55 }
        });
        var specialSignatures = signatureWordTextCell(signatureCell, widths[4], {
          size:12, align:'center', shading:fill, margins:{ top:20, bottom:20, start:35, end:35 }
        });
        rows.push(signatureWordRow([specialLabel, specialNames, specialSignatures],
          signatureWordTwips(height), false));
        return;
      }
      var committee = cells.find(function (cell) { return cell.classList.contains('sig-committee'); }) || cells[0];
      var grade = cells.find(function (cell) { return cell.classList.contains('sig-grade'); }) || cells[1];
      var subject = cells.find(function (cell) { return cell.classList.contains('sig-subject'); }) || cells[2];
      var names = cells.find(function (cell) { return cell.classList.contains('sig-invigilators'); }) || cells[3];
      var signatures = cells.find(function (cell) { return cell.classList.contains('sig-signatures'); }) || cells[4];
      var codeNode = grade && grade.querySelector('.sig-grade-pair');
      var gradeText = codeNode ? signatureWordText(codeNode) : signatureWordText(grade);
      var nameRows = signatureWordRowsFromCell(names);
      var signatureRows = signatureWordRowsFromCell(signatures);
      var rowFill = fill;
      var bodyCells = [
        signatureWordCell(signatureWordParagraph(signatureWordText(committee), {
          size:11.2, bold:true, color:'1B365D', align:'center', font:'Noto Kufi Arabic', lineSpacing:270
        }), widths[0], { shading:rowFill, vAlign:'center', margins:{ top:35, bottom:35, start:40, end:40 } }),
        signatureWordCell(signatureWordParagraph(gradeText, {
          size:12, bold:true, color:'1B365D', align:'center', rtl:false, font:'Noto Kufi Arabic', lineSpacing:270
        }), widths[1], { shading:rowFill, vAlign:'center', margins:{ top:35, bottom:35, start:25, end:25 } }),
        signatureWordCell(signatureWordParagraph(signatureWordText(subject), {
          size:11.8, bold:false, color:'0F172A', align:'center', font:'Noto Sans Arabic', lineSpacing:270
        }), widths[2], { shading:rowFill, vAlign:'center', margins:{ top:40, bottom:40, start:45, end:45 } }),
        signatureWordTextCell(names, widths[3], { size:12.2, align:'right', shading:rowFill,
          margins:{ top:20, bottom:20, start:90, end:55 }, lineSpacing:280 }),
        signatureWordTextCell(signatures, widths[4], { size:12, align:'center', shading:rowFill,
          margins:{ top:20, bottom:20, start:35, end:35 }, lineSpacing:280 })
      ];
      // The model's measured row height is carried directly into Word.
      bodyCells.forEach(function (cellXml) { void cellXml; });
      rows.push(signatureWordRow(bodyCells, signatureWordTwips(height), false));
    });
    return signatureWordTable(widths, rows, {
      outerColor:'1B365D', outerSize:10, innerColor:'CBD5E1', innerSize:6,
      cellMargins:{ top:25, bottom:25, start:35, end:35 }
    });
  }
  function signatureWordDutySection(section, width) {
    if (!section) return '';
    var title = section.querySelector('.floor-duty-title');
    var titleRows = [signatureWordRow([
      signatureWordCell(signatureWordParagraph(signatureWordText(title), {
        size:11, bold:true, color:'FFFFFF', align:'center', font:'Noto Kufi Arabic', lineSpacing:250
      }), width, { shading:'2B4C7E', vAlign:'center', margins:{ top:45, bottom:45, start:35, end:35 } })
    ], signatureWordTwips(7), true)];
    var titleTable = signatureWordTable([width], titleRows, {
      borders:false, cellMargins:{ top:0, bottom:0, start:0, end:0 }
    });
    var source = section.querySelector('.floor-duty-table');
    if (!source) return titleTable;
    var widths = [Math.round(width * 0.08), Math.round(width * 0.66), 0];
    widths[2] = width - widths[0] - widths[1];
    var rows = [];
    var headers = Array.from(source.querySelectorAll('thead th')).map(function (cell, index) {
      return signatureWordCell(signatureWordParagraph(signatureWordText(cell), {
        size:10.6, bold:true, color:'1B365D', align:'center', font:'Noto Kufi Arabic', lineSpacing:230
      }), widths[index], { shading:'E8EEF5', vAlign:'center',
        margins:{ top:40, bottom:40, start:25, end:25 } });
    });
    rows.push(signatureWordRow(headers, signatureWordTwips(7.2), true));
    Array.from(source.querySelectorAll('tbody tr')).forEach(function (row, index) {
      var cells = Array.from(row.children);
      var rowHeight = Number(row.getAttribute('data-reserve-row-height-mm') ||
        row.getAttribute('data-floor-row-height-mm') || 17.8);
      var fill = index % 2 ? 'F4F6FA' : 'FFFFFF';
      rows.push(signatureWordRow([
        signatureWordCell(signatureWordParagraph(signatureWordText(cells[0]), {
          size:10, bold:false, color:'1B365D', align:'center', font:'Noto Kufi Arabic', rtl:false, lineSpacing:240
        }), widths[0], { shading:fill, vAlign:'center', margins:{ top:25, bottom:25, start:15, end:15 } }),
        signatureWordCell(signatureWordParagraph(signatureWordText(cells[1]), {
          size:section.classList.contains('reserve-duty-section') ? 10 : 11.5,
          bold:false, color:'0F172A', align:'right', font:'Noto Sans Arabic', lineSpacing:250
        }), widths[1], { shading:fill, vAlign:'center', margins:{ top:30, bottom:30, start:85, end:55 } }),
        signatureWordCell(signatureWordParagraph('', {
          size:8, align:'center', color:'0F172A', lineSpacing:220
        }), widths[2], { shading:fill, vAlign:'center', margins:{ top:25, bottom:25, start:20, end:20 } })
      ], signatureWordTwips(rowHeight), false));
    });
    var dataTable = signatureWordTable(widths, rows, {
      outerColor:'1B365D', outerSize:8, innerColor:'CBD5E1', innerSize:6,
      cellMargins:{ top:15, bottom:15, start:20, end:20 }
    });
    return titleTable + dataTable;
  }
  function signatureWordDutyContainer(container, width, isReserveColumns) {
    if (!container) return '';
    if (isReserveColumns) {
      var groupWidths = [Math.round(width / 2), Math.floor(width / 2)];
      var groups = Array.from(container.querySelectorAll(':scope > .reserve-duty-section'));
      var groupCells = [null, null];
      groups.forEach(function (section, index) {
        var match = String(section.getAttribute('style') || '').match(/grid-column\s*:\s*([12])/i);
        var slot = match ? Number(match[1]) - 1 : (groupCells[0] ? 1 : 0);
        if (groupCells[slot]) slot = 1 - slot;
        groupCells[slot] = signatureWordDutySection(section, groupWidths[slot]);
      });
      return signatureWordTable(groupWidths, [signatureWordRow([
        signatureWordCell(groupCells[0] ? '<w:p/>' + groupCells[0] + '<w:p/>' : '<w:p/>', groupWidths[0], {
          vAlign:'top', margins:{ top:0, bottom:0, start:25, end:25 }
        }),
        signatureWordCell(groupCells[1] ? '<w:p/>' + groupCells[1] + '<w:p/>' : '<w:p/>', groupWidths[1], {
          vAlign:'top', margins:{ top:0, bottom:0, start:25, end:25 }
        })
      ], 0, false)], { borders:false, cellMargins:{ top:0, bottom:0, start:0, end:0 } });
    }
    return signatureWordDutySection(container, width);
  }
  function signatureWordDutyGrid(page) {
    var grid = page.querySelector('.signature-duty-grid');
    if (!grid) return '';
    // Word generation must not depend on :scope support or a particular
    // wrapper depth: the PDF renderer may emit either a single reserve section
    // or a two-period reserve-columns wrapper, followed by the floor section.
    var directChildren = Array.from(grid.children || []);
    var reserve = directChildren.find(function (child) {
      return child.classList && (child.classList.contains('reserve-duty-section') ||
        child.classList.contains('reserve-duty-columns'));
    }) || grid.querySelector('.reserve-duty-columns, .reserve-duty-section');
    var floor = directChildren.find(function (child) {
      return child.classList && child.classList.contains('floor-monitor-duty-section');
    }) || grid.querySelector('.floor-monitor-duty-section');
    var width = 5386;
    var reserveContent = reserve
      ? signatureWordDutyContainer(reserve, width, reserve.classList.contains('reserve-duty-columns'))
      : '<w:p/>';
    var floorContent = floor ? signatureWordDutySection(floor, width) : '<w:p/>';
    return signatureWordTable([5386,5386], [signatureWordRow([
      signatureWordCell('<w:p/>' + reserveContent + '<w:p/>', 5386, {
        vAlign:'top', margins:{ top:0, bottom:0, start:30, end:55 }
      }),
      signatureWordCell('<w:p/>' + floorContent + '<w:p/>', 5386, {
        vAlign:'top', margins:{ top:0, bottom:0, start:55, end:30 }
      })
    ], 0, false)], { borders:false, cellMargins:{ top:0, bottom:0, start:0, end:0 } });
  }
  function signatureWordHeader(page) {
    var header = page.querySelector('.sig-official-header');
    if (!header) return '';
    var right = header.querySelector('.header-right');
    var center = header.querySelector('.header-center');
    var left = header.querySelector('.header-left');
    var rightLines = right ? Array.from(right.querySelectorAll('.sig-header-line,.sig-school-name')) : [];
    var rightContent = rightLines.map(function (line) {
      return signatureWordParagraph(signatureWordText(line), {
        size:line.classList.contains('sig-school-name') ? 9.2 : 10.2,
        bold:true, color:'1B365D', align:'right', font:'Noto Kufi Arabic',
        lineSpacing:260
      });
    }).join('');
    var heading = center && center.querySelector('h1');
    var centerContent = signatureWordParagraph(signatureWordText(heading) || 'كشف التوقيع على المراقبة', {
      size:15.5, bold:true, color:'1B365D', align:'center', font:'Noto Kufi Arabic', lineSpacing:360
    });
    var period = center && center.querySelector('.sig-period-heading');
    if (period) {
      var periodText = signatureWordText(period);
      var periodWidth = 2600;
      var periodCell = signatureWordCell(signatureWordParagraph(periodText, {
        size:11, bold:true, color:'6B5014', align:'center', font:'Noto Kufi Arabic', lineSpacing:280
      }), periodWidth, {
        shading:'F6F1E6', vAlign:'center', margins:{ top:55, bottom:55, start:80, end:80 },
        borders:'<w:top w:val="single" w:sz="8" w:color="A9863C"/><w:left w:val="single" w:sz="8" w:color="A9863C"/><w:bottom w:val="single" w:sz="8" w:color="A9863C"/><w:right w:val="single" w:sz="8" w:color="A9863C"/>'
      });
      centerContent += signatureWordTable([periodWidth], [signatureWordRow([periodCell], signatureWordTwips(8.5), true)], {
        borders:false, align:'center', cellMargins:{ top:0, bottom:0, start:0, end:0 }
      });
    }
    var term = left && left.querySelector('.sig-term-line');
    var dateLine = left && left.querySelector('.sig-date-line');
    var dateValue = dateLine && dateLine.querySelector('.sig-date-value');
    var dateText = signatureWordText(dateLine);
    var dateOnly = dateValue ? signatureWordText(dateValue) : '';
    var dateLabel = dateOnly ? dateText.replace(dateOnly, '').trim() : dateText;
    var leftContent = signatureWordParagraph(signatureWordText(term), {
      size:9.3, bold:true, color:'0F172A', align:'right', lineSpacing:250
    });
    if (dateOnly) {
      leftContent += signatureWordParagraph([
        signatureWordRun(dateLabel, { size:9.3, bold:true, color:'0F172A', rtl:true }),
        signatureWordRun(dateOnly, { size:9.3, bold:true, color:'0F172A', rtl:false })
      ], { align:'right', rtl:true, lineSpacing:250 });
    } else {
      leftContent += signatureWordParagraph(dateLabel, {
        size:9.3, bold:true, color:'0F172A', align:'right', lineSpacing:250
      });
    }
    var widths = [3663, 3986, 3123];
    var cells = [
      signatureWordCell(rightContent, widths[0], { vAlign:'center', margins:{ top:0, bottom:0, start:50, end:30 } }),
      signatureWordCell(centerContent, widths[1], { vAlign:'center', margins:{ top:0, bottom:0, start:20, end:20 } }),
      signatureWordCell(leftContent, widths[2], { vAlign:'center', margins:{ top:0, bottom:0, start:25, end:45 } })
    ];
    var table = signatureWordTable(widths, [signatureWordRow(cells, signatureWordTwips(30), true)], {
      borders:false, cellMargins:{ top:0, bottom:0, start:0, end:0 }
    });
    var navyLine = signatureWordTable([10772], [signatureWordRow([
      signatureWordCell('<w:p/>', 10772, { shading:'1B365D', vAlign:'center',
        margins:{ top:0, bottom:0, start:0, end:0 } })
    ], signatureWordTwips(0.58), true)], { borders:false, cellMargins:{ top:0, bottom:0, start:0, end:0 } });
    var goldLine = signatureWordTable([10772], [signatureWordRow([
      signatureWordCell('<w:p/>', 10772, { shading:'A9863C', vAlign:'center',
        margins:{ top:0, bottom:0, start:0, end:0 } })
    ], signatureWordTwips(0.26), true)], { borders:false, cellMargins:{ top:0, bottom:0, start:0, end:0 } });
    return table + navyLine + goldLine;
  }
  function buildNativeSignatureDocx(reportHtml) {
    var host = document.createElement('div');
    host.innerHTML = String(reportHtml || '');
    var pages = Array.from(host.querySelectorAll('.os-page'));
    if (!pages.length) throw new Error('لا توجد صفحات فعلية لتحويلها إلى Word.');
    var body = pages.map(function (page, index) {
      var output = '';
      if (index > 0) {
        output += '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>';
      }
      output += signatureWordHeader(page);
      var mainTable = signatureWordMainTable(page);
      if (mainTable) output += mainTable;
      output += signatureWordDutyGrid(page);
      return output;
    }).join('');
    var documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:body>' + body +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="510" w:right="567" w:bottom="510" w:left="567" w:header="0" w:footer="0" w:gutter="0"/>' +
      '<w:cols w:space="0"/></w:sectPr></w:body></w:document>';
    return documentXml;
  }

  function createSignatureDocx(reportHtml) {
    var documentXml = buildNativeSignatureDocx(reportHtml);
    var types = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
    var rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
    return zipWordParts([
      {name:'[Content_Types].xml',content:types},
      {name:'_rels/.rels',content:rootRels},
      {name:'word/document.xml',content:documentXml}
    ]);
  }
  function downloadSignatureWord(kind) {
    if (kind !== 'signature') return false;
    return withPrintDataSnapshot(function() {
      var dates = printDatesFromControls();
      if (!dates.length) { notify('لا توجد أيام اختبارات فعلية ضمن نطاق الطباعة المحدد.'); return false; }
      var access = accessGate('signature');
      if (!access.ok) { notify(access.message); return false; }
      if (!canPrintSignatureDates(dates)) return false;
      try {
        var html = signatureHtml(dates);
        if (!html || !String(html).trim()) {
          notify('لا توجد سجلات فعلية مناسبة لكشف التوقيع في نطاق التاريخ المحدد.');
          return false;
        }
        var bytes = createSignatureDocx(html);
        var blob = new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
        var url = URL.createObjectURL(blob);
        var label = !dates.length ? 'بدون-تاريخ' : dates.length === 1 ? displayDate(dates[0]).replace(/\//g,'-') :
          displayDate(dates[0]).replace(/\//g,'-') + '_إلى_' + displayDate(dates[dates.length-1]).replace(/\//g,'-');
        var link = document.createElement('a');
        link.href = url; link.download = 'كشف التوقيع اليومي_' + label + '.docx';
        link.style.display = 'none'; document.body.appendChild(link); link.click(); link.remove();
        root.setTimeout(function() { URL.revokeObjectURL(url); },60000);
        notify('تم تجهيز ملف Word القابل للتعديل من أحدث البيانات المحفوظة.','success');
        return true;
      } catch (error) {
        notify('تعذر إنشاء ملف Word: ' + val(error && error.message || error),'error');
        return false;
      }
    });
  }

  function releaseModel(dateFilter) {
    if (typeof state === 'undefined' || !state ||
        typeof ConstraintValidator === 'undefined' ||
        typeof ConstraintValidator.buildReleaseMap !== 'function' ||
        typeof getActiveCommittees !== 'function') return [];
    var teachers = [].concat(state.teachers && state.teachers.omani || [],
      state.teachers && state.teachers.expat || []);
    var plan;
    try {
      plan = ConstraintValidator.buildReleaseMap(activeRecords(), teachers, { skipRecommendationOptimization:true });
    } catch (_) { return []; }
    var allowed = Array.isArray(dateFilter) && dateFilter.length
      ? new Set(dateFilter.map(dateKey)) : null;
    return (Array.isArray(plan && plan.scheduleRows) ? plan.scheduleRows : [])
      .reduce(function(out,row) {
        var examDate = dateKey(row && row.examDate);
        if (!dateParts(examDate) || (allowed && !allowed.has(examDate))) return out;
        var status = row.status === 'released' ? 'release' :
          row.status === 'none' ? 'none' :
          row.status === 'invalid' ? 'invalid' : 'pending';
        out.push({
          key:val(row.key), subject:val(row.subjectLabel || row.examLabel || row.groupLabel),
          stage:val(row.stageLabel), stageId:val(row.stageId), examDate:examDate,
          releaseDate:status === 'release' && dateParts(row.releaseDate)
            ? dateKey(row.releaseDate) : '',
          statusLabel:val(row.statusLabel),
          status:status
        });
        return out;
      },[]).sort(function(a,b) {
        return a.examDate.localeCompare(b.examDate) ||
          a.stage.localeCompare(b.stage,'ar') || a.subject.localeCompare(b.subject,'ar');
      });
  }

  function releaseHtml(dateFilter) {
    var rows = releaseModel(dateFilter).filter(function(row) {
      return row.status === 'release' && dateParts(row.releaseDate);
    });
    if (!rows.length) return '';
    var body = rows.map(function(row) {
      var releaseLabel = row.status === 'none' ? '—' :
        row.status === 'invalid' ? (row.statusLabel || 'تاريخ التفريغ المحدد غير صالح') :
        row.status === 'release' && row.releaseDate
          ? dayName(row.releaseDate) + ' — ' + displayDate(row.releaseDate)
          : '—';
      return '<tr><td>' + esc(row.subject) + '</td><td>' + esc(row.stage) +
        '</td><td><bdi dir="ltr">' + esc(displayDate(row.examDate)) + '</bdi></td>' +
        '<td>' + esc(releaseLabel) + '</td></tr>';
    }).join('');
    return '<section class="release-page">' + officialHeaderHtml(
      'كشف تفريغ المواد للتصحيح', termLabel(),
      'المادة والصف وتاريخ الاختبار وقرار التفريغ المعتمد من الكنترول'
    ) + '<table class="release-table"><thead><tr><th>المادة</th><th>الصف</th>' +
      '<th>تاريخ الاختبار</th><th>قرار التفريغ / التاريخ المعتمد</th></tr></thead><tbody>' +
      body + '</tbody></table></section>';
  }

  function comprehensiveReportHtml(dateFilter) {
    var dates = Array.isArray(dateFilter) ? dateFilter.slice() :
      (dateFilter ? [dateKey(dateFilter)] : []);
    if (!dates.length) dates = uniqueDates(activeRecords());
    dates = Array.from(new Set(dates.concat(specialCommitteeRecords().map(function (record) { return dateKey(record.date); })))).sort();
    var output = [];
    var scopes = [{key:'core',label:'الصفوف 9–11'},{key:'grade12',label:'الصف الثاني عشر — مسار مستقل'}];
    dates.forEach(function(date) {
      if (!dateParts(date)) return;
      scopes.forEach(function(scope) {
        var model = signatureModel(date,scope.key);
        if (!model.rows.length && !model.floorMonitors.length && !model.reserveTeachers.length && !model.specialRows.length) return;
        var pages = [];
        for (var i=0;i<model.rows.length;i+=8) pages.push(model.rows.slice(i,i+8));
        if (!pages.length && model.specialRows.length) pages.push([]);
        var support = model.reserveTeachers.map(function(item) {
          return {kind:'reserve',name:item.name,period:periodLabel(Number(item.periodId)) || item.periodId};
        }).concat(model.floorMonitors.map(function(item) {
          return {kind:'floor',name:item.name,period:item.periodLabel};
        }));
        var supportOnLastPage = pages.length && support.length <= 8 &&
          pages[pages.length-1].length + model.specialRows.length <= 5;
        var supportPages = [];
        if (!supportOnLastPage) {
          for (var offset=0;offset<support.length;offset+=18) supportPages.push(support.slice(offset,offset+18));
        }
        function supportHtml(items) {
          return ['reserve','floor'].map(function(kind) {
            var rows = items.filter(function(item) { return item.kind === kind; });
            if (!rows.length) return '';
            var label = kind === 'reserve' ? 'الاحتياط' : 'مراقبو الدور — تعيين يدوي';
            return '<div class="cr-section-title">' + label + '</div><table class="cr-table cr-' + kind +
              '-table"><thead><tr><th>الاسم</th><th>الفترة</th></tr></thead><tbody>' +
              rows.map(function(item) { return '<tr><td>' + esc(item.name) + '</td><td>' + esc(item.period) + '</td></tr>'; }).join('') +
              '</tbody></table>';
          }).join('');
        }
        var header = '<header class="cr-header"><div class="cr-header-right">سلطنة عُمان<br>وزارة التعليم<br>'+
          'المديرية العامة للتعليم بالسويق<br>مدرسة أبو دجانة الأنصاري للبنين (9–12)</div>'+
          '<div class="cr-header-center"><h1>الكشف الشامل للجان والمراقبين</h1><p>'+esc(termLabel())+'</p>'+
          '<p>'+esc(model.day)+' — '+esc(displayDate(date))+' — '+esc(scope.label)+'</p></div>'+
          '<div class="cr-header-left">كشف رسمي<br>مراقبة الاختبارات<br>الصفوف 9–12</div></header>';
        var approvals = '<div class="cr-approvals"><span>مسؤول الكنترول: __________________</span>'+
          '<span>رئيس لجنة الكنترول: __________________</span><span>اعتماد مدير المدرسة: __________________</span></div>';
        var footer = '<footer class="cr-footer">مدرسة أبو دجانة الأنصاري للبنين (9–12) | مستخرج من بيانات الكنترول المحفوظة</footer></section>';
        pages.forEach(function(pageRows,pageIndex) {
          var body = pageRows.map(function(record) {
            var time = record.start && record.end ? '<bdi dir="ltr">'+esc(record.start)+' – '+esc(record.end)+'</bdi>' : 'غير محدد';
            return '<tr class="cr-row"><td class="cr-number">لجنة رقم '+esc(record.committeeNum)+'</td>'+
              '<td class="cr-grade"><bdi dir="ltr">'+esc(classCode(record))+'</bdi></td>'+
              '<td class="cr-subject">'+esc(preciseSubject(record) || 'المادة غير محددة')+'</td>'+
              '<td class="cr-monitors"><div class="cr-split">'+esc(val(record.inv1Name) || 'غير مسند')+'</div>'+
              '<div class="cr-split">'+esc(val(record.inv2Name) || 'غير مسند')+'</div></td>'+
              '<td class="cr-signatures"><div class="cr-split"></div><div class="cr-split"></div></td>'+
              '<td class="cr-time">'+time+'</td></tr>';
          }).join('') + (pageIndex === pages.length-1 ? model.specialRows.map(function (record) {
            var grades = (record.stageLabels || []).join(' + ');
            return '<tr class="cr-special-row"><td class="cr-number">اللجنة الخاصة</td>' +
              '<td class="cr-grade">' + esc(grades || '—') + '</td>' +
              '<td class="cr-subject">لجنة الطلبة ذوي الاحتياجات الخاصة</td>' +
              '<td class="cr-monitors"><div class="cr-split">' + esc(record.inv1Name || '—') + '</div>' +
              '<div class="cr-split">' + esc(record.requiredMonitorCount === 1 ? '—' : (record.inv2Name || 'غير مستكمل')) + '</div></td>' +
              '<td class="cr-signatures"><div class="cr-split"></div><div class="cr-split"></div></td>' +
              '<td class="cr-time"><bdi dir="ltr">' + esc(specialTimeLabel(record)) + '</bdi></td></tr>';
          }).join('') : '');
          var lastPage = pageIndex === pages.length-1;
          output.push('<section class="cr-page">'+header+
            '<div class="cr-section-title">'+scope.label+'</div><table class="cr-table"><thead><tr>'+
            '<th>رقم اللجنة</th><th>الصف / الشعبة</th><th>المادة الاختبارية</th>'+
            '<th>أسماء المراقبين</th><th>التوقيع</th><th>وقت الاختبار</th></tr></thead><tbody>'+body+'</tbody></table>'+
            (lastPage && supportOnLastPage ? supportHtml(support) : '') +
            (lastPage && !supportPages.length ? approvals : '') + footer);
        });
        supportPages.forEach(function(items,index) {
          output.push('<section class="cr-page">'+header+supportHtml(items)+
            (index === supportPages.length-1 ? approvals : '')+footer);
        });

      });
    });
    var totalPages = output.length;
    return output.map(function(page,index) {
      return page.replace('</footer></section>', '<span>صفحة '+(index+1)+' من '+totalPages+'</span></footer></section>');
    }).join('');
  }

  function timeMinutes(value) {
    var match = val(value).match(/^([01]\d|2[0-3]):([0-5]\d)$/);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  }
  function durationMinutes(record) {
    var start = timeMinutes(record && record.start), end = timeMinutes(record && record.end);
    return start !== null && end !== null && end > start ? end - start : null;
  }
  function formatDuration(minutes) {
    if (!Number.isFinite(minutes) || minutes < 0) return '';
    var total = Math.round(minutes);
    return String(Math.floor(total / 60)).padStart(2,'0') + ':' +
      String(total % 60).padStart(2,'0');
  }
  function periodNumber(record) {
    var raw = val(record && record.periodId);
    if (/^(?:1|p1|period[-_ ]?1|first)$/i.test(raw) || /الفترة\s*(الأولى|الاولى)/.test(raw)) return 1;
    if (/^(?:2|p2|period[-_ ]?2|second)$/i.test(raw) || /الفترة\s*الثانية/.test(raw)) return 2;
    var match = raw.match(/(?:فترة|period)[\s_-]*(\d+)/i);
    return match ? Number(match[1]) : 0;
  }
  // WhatsApp reporting follows the official timetable clock when the schedule
  // has no explicit numeric period (the engine may use IDs such as start-480).
  // Explicit period numbers always win; otherwise 08:00 is period 1 and
  // 10:30/11:00 are period 2, matching the school's approved exam timetable.
  function whatsappPeriodNumber(record) {
    var explicit = periodNumber(record);
    if (explicit) return explicit;
    var minutes = whatsappClockMinutes(record);
    if (minutes === 480) return 1;
    if (minutes === 630 || minutes === 660) return 2;
    return 0;
  }
  function periodLabel(number) {
    if (number === 1) return 'الفترة الأولى';
    if (number === 2) return 'الفترة الثانية';
    return number > 2 ? 'الفترة رقم ' + number : '';
  }

  // The read-only viewer intentionally skips the expensive global derived-state
  // recompute during boot. Build correction rows locally from the saved official
  // decisions so print reports never depend on state.gradingReleaseSchedule having
  // been pre-populated by an admin-only recompute. This does not write to state,
  // rerun allocation, or alter any committee/teacher assignment.
  function approvedCorrectionReleaseRowsForPrint(records) {
    var derivedRows = [];
    var officialRows = [];
    try {
      if (typeof ConstraintValidator !== 'undefined' &&
          typeof ConstraintValidator.buildReleaseMap === 'function') {
        var plan = ConstraintValidator.buildReleaseMap(
          Array.isArray(records) ? records : [],
          undefined,
          { skipRecommendationOptimization:true }
        );
        if (plan && Array.isArray(plan.scheduleRows)) {
          officialRows = plan.scheduleRows;
          derivedRows = officialRows.filter(function (row) {
            return row && row.status === 'released' &&
              !!dateKey(row.releaseDate || row.savedReleaseDate || row.date);
          });
        }
      }
    } catch (_) {
      // Use the legacy official projection below if a read-only rebuild is not
      // available for an older saved snapshot.
      officialRows = [];
      derivedRows = [];
    }

    // Compatibility: legacy snapshots/tests may carry approved rows that no
    // longer have a matching event in the current official exam schedule. Keep
    // only those unmatched rows. When an event does exist in the rebuilt plan,
    // its current saved decision (including "none"/pending) always takes priority.
    function rowSignatures(row) {
      if (!row || typeof row !== 'object') return [];
      var rawGroup = val(row.groupId);
      var group = ['science-physics','science-chemistry','science-biology','science-environmental']
        .includes(rawGroup) ? 'science' : rawGroup;
      var stages = Array.isArray(row.stageIds) && row.stageIds.length
        ? row.stageIds.map(String).sort().join('+')
        : val(row.stageId);
      var rawSubject = val(row.subjectKey || row.subjectLabel || row.examLabel || row.subject);
      var subject = typeof normalizeTeacherExamSubject === 'function'
        ? normalizeTeacherExamSubject(rawSubject) : rawSubject;
      var examId = val(row.examId || row.examKey);
      var examDate = dateKey(row.examDate || '');
      var signatures = [];
      if (val(row.key)) signatures.push('key:' + val(row.key));
      // Match rows only when they identify the same scheduled exam, not
      // merely the same subject/cohort/date. Several approved exam events can
      // share a subject and exam date but have different correction dates.
      if (group && stages && subject && examId) {
        signatures.push('event:' + [group,stages,examId,examDate,subject].join('|'));
      }
      return signatures;
    }

    var officialSignatures = new Set();
    officialRows.forEach(function (row) {
      rowSignatures(row).forEach(function (signature) {
        officialSignatures.add(signature);
      });
    });
    var combined = derivedRows.slice();
    var combinedSignatures = new Set();
    combined.forEach(function (row) {
      rowSignatures(row).forEach(function (signature) {
        combinedSignatures.add(signature);
      });
    });

    (Array.isArray(state.gradingReleaseSchedule) ? state.gradingReleaseSchedule : [])
      .filter(function (row) {
        return row && row.status === 'released' &&
          !!dateKey(row.releaseDate || row.savedReleaseDate || row.date);
      })
      .forEach(function (row) {
        var signatures = rowSignatures(row);
        // A current official event always wins over its cached projection.
        if (signatures.some(function (signature) { return officialSignatures.has(signature); })) return;
        // Prevent a second copy where two legacy aliases point at the same row.
        if (signatures.some(function (signature) { return combinedSignatures.has(signature); })) return;
        combined.push(row);
        signatures.forEach(function (signature) {
          combinedSignatures.add(signature);
        });
      });

    return combined;
  }

  // Workload accounting keeps the two bases separately (core 9–11 and paid Grade 12).
  // In combined mode each teacher/date is one unique duty day; the three printed
  // totals are core minutes, paid minutes and their additive equivalent total.
  // This reporting view does not feed paid Grade 12 minutes back into core allocation fairness.
  function hoursModel(scope, dateFilter) {
    var reportSettings = typeof ExamConfig !== 'undefined' && ExamConfig.HOURS_REPORT_SETTINGS
      ? ExamConfig.HOURS_REPORT_SETTINGS : null;
    var fallbackCommitteeHours = Number(reportSettings && reportSettings.defaultCommitteeHours);
    var fallbackMinutes = Number.isFinite(fallbackCommitteeHours) && fallbackCommitteeHours > 0
      ? Math.round(fallbackCommitteeHours * 60) : null;
    function reportCommitteeMinutes(record) {
      var duration = durationMinutes(record);
      return duration === null && fallbackMinutes !== null ? fallbackMinutes : duration;
    }
    var grade12Scope = scope === 'grade12';
    var combinedScope = scope === 'combined';
    var allRecords = activeRecords(dateFilter);
    // Index the expanded schedule once so each saved floor-monitor assignment
    // resolves its date/period in constant time instead of rescanning all rows.
    var recordsByDatePeriod = new Map();
    // Committee assignments may be empty on an official exam day while a
    // floor-monitor duty still exists. Resolve its grade from the official
    // schedule as well as from active committee records, without creating
    // synthetic committees or feeding floor duties into monitoring hours.
    var periodSources = allRecords.concat(
      Array.isArray(state.examSchedule) ? state.examSchedule : []
    );
    periodSources.forEach(function (record) {
      var date = dateKey(record && record.date);
      if (!date) return;
      var key = date + '|' + getExamPeriodId(record);
      if (!recordsByDatePeriod.has(key)) recordsByDatePeriod.set(key, []);
      recordsByDatePeriod.get(key).push(record);
    });
    var records = allRecords.filter(function (item) {
      return combinedScope ? true : grade12Scope ? item.stageId === 'grade12'
        : ['grade9','grade10','grade11'].includes(item.stageId);
    });
    var specialRows = specialCommitteeRecords(dateFilter).filter(function (record) {
      var stages = Array.isArray(record.stageIds) ? record.stageIds : [];
      var hasCore = stages.some(function (stageId) {
        return ['grade9','grade10','grade11'].includes(stageId);
      });
      var hasGrade12 = stages.includes('grade12');
      return combinedScope ? (hasCore || hasGrade12) :
        grade12Scope ? (hasGrade12 && !hasCore) : hasCore;
    });
    var selectedDates = Array.isArray(dateFilter)
      ? new Set(dateFilter.map(dateKey).filter(Boolean))
      : (dateFilter ? new Set([dateKey(dateFilter)].filter(Boolean)) : null);
    // Rebuild from the saved decisions for this report snapshot. In viewer mode
    // state.gradingReleaseSchedule is intentionally empty after a fast boot, even
    // though gradingReleaseDecisions and the official exam schedule are present.
    var correctionRows = approvedCorrectionReleaseRowsForPrint(allRecords)
      .filter(function (row) {
        var date = dateKey(row.releaseDate || row.savedReleaseDate || row.date);
        if (!date || (selectedDates && !selectedDates.has(date))) return false;
        var stages = Array.isArray(row.stageIds) && row.stageIds.length ? row.stageIds :
          (row.stageId ? [row.stageId] : []);
        var hasCore = stages.some(function (stageId) {
          return ['grade9','grade10','grade11'].includes(stageId);
        });
        var hasGrade12 = stages.includes('grade12');
        return combinedScope ? (hasCore || hasGrade12) :
          grade12Scope ? (hasGrade12 && !hasCore) : hasCore;
      });
    // Resolve every assignment against the complete directory so teacher IDs remain stable,
    // while the main 9–11 sheet lists every teacher in the system, including zero-duty rows.
    var maps = mapsForRoster(false);
    var assignments = assignmentMap();
    var floorAssignments = (Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : [])
      .filter(function (assignment) {
        var date = dateKey(assignment && assignment.date);
        return date && (!selectedDates || selectedDates.has(date));
      });
    var reserveAssignments = (Array.isArray(state.reserveTeacherAssignments) ? state.reserveTeacherAssignments : [])
      .filter(function (assignment) {
        var date = dateKey(assignment && assignment.date);
        return date && (!selectedDates || selectedDates.has(date));
      });
    var dates = Array.from(new Set(uniqueDates(records).concat(
      specialRows.map(function (record) { return dateKey(record.date); }),
      correctionRows.map(function (row) { return dateKey(row.releaseDate || row.savedReleaseDate || row.date); }),
      floorAssignments.map(function (assignment) { return dateKey(assignment && assignment.date); }),
      reserveAssignments.map(function (assignment) { return dateKey(assignment && assignment.date); })
    ).filter(Boolean))).sort();
    var duties = new Map();
    var rosterByKey = new Map();

    if (!grade12Scope) {
      // Core-only comparisons use the same eligible roster as grades 9–11.
      // The combined official report includes the full school directory.
      teacherRoster(combinedScope ? false : true).forEach(function (teacher) {
        rosterByKey.set(personKey(teacher), teacher);
      });
    }

    function ensureDuty(person,date) {
      var key = personKey(person);
      if (!key) return null;
      if (!rosterByKey.has(key)) {
        rosterByKey.set(key,{
          id:val(person.id),name:val(person.name),key:key,
          source:person.source || person,order:rosterByKey.size
        });
      }
      var dutyKey = key + '|' + date;
      if (!duties.has(dutyKey)) duties.set(dutyKey,{
        entries:[],seenUids:new Set(),totalMinutes:0,coreMinutes:0,grade12Minutes:0,
        hasUnknownDuration:false,hasUnknownCoreDuration:false,hasUnknownGrade12Duration:false,
        floorMonitor:false,reserve:false,reserveEntries:[],correctionEntries:[]
      });
      return duties.get(dutyKey);
    }

    records.forEach(function (record) {
      var saved = assignments.get(record.uid);
      if (!saved) return;
      var peopleSeen = new Set();
      ['inv1','inv2'].forEach(function (slot) {
        var person = resolveSavedPerson(saved,slot,maps);
        var key = personKey(person);
        if (!person || !key || peopleSeen.has(key)) return;
        peopleSeen.add(key);
        var duty = ensureDuty(person,record.date);
        if (!duty || duty.seenUids.has(record.uid)) return;
        duty.seenUids.add(record.uid);
        var duration = reportCommitteeMinutes(record);
        var isPaidGrade12 = record.stageId === 'grade12';
        if (duration === null) {
          duty.hasUnknownDuration = true;
          if (isPaidGrade12) duty.hasUnknownGrade12Duration = true;
          else duty.hasUnknownCoreDuration = true;
        } else {
          duty.totalMinutes += duration;
          if (isPaidGrade12) duty.grade12Minutes += duration;
          else duty.coreMinutes += duration;
        }
        duty.entries.push({
          uid:record.uid,committeeNum:val(record.committeeNum),stageId:record.stageId,
          classCode:printClassLabel(record),duration:duration,
          periodNumber:periodNumber(record)
        });
      });
    });

    // Special-committee duty is tracked in the printed workload report but is
    // deliberately not written into state.assignments or any fairness engine.
    specialRows.forEach(function (record) {
      var stageIds = Array.isArray(record.stageIds) ? record.stageIds : [];
      var hasCoreStage = stageIds.some(function (stageId) {
        return ['grade9','grade10','grade11'].includes(stageId);
      });
      var isPaidGrade12 = stageIds.includes('grade12') && !hasCoreStage;
      var duration = Number.isSafeInteger(Number(record.actualMinutes))
        ? Number(record.actualMinutes) : reportCommitteeMinutes(record);
      var peopleSeen = new Set();
      [record.inv1, record.requiredMonitorCount === 2 ? record.inv2 : null].forEach(function (person) {
        var key = personKey(person);
        if (!person || !key || peopleSeen.has(key)) return;
        peopleSeen.add(key);
        var duty = ensureDuty(person,record.date);
        if (!duty || duty.seenUids.has(record.uid)) return;
        duty.seenUids.add(record.uid);
        if (duration === null) {
          duty.hasUnknownDuration = true;
          if (isPaidGrade12) duty.hasUnknownGrade12Duration = true;
          else duty.hasUnknownCoreDuration = true;
        } else {
          duty.totalMinutes += duration;
          if (isPaidGrade12) duty.grade12Minutes += duration;
          else duty.coreMinutes += duration;
        }
        duty.entries.push({
          uid:record.uid,committeeNum:'خ',stageId:isPaidGrade12 ? 'grade12' :
            (stageIds.find(function (stageId) { return ['grade9','grade10','grade11'].includes(stageId); }) || 'grade9'),
          stageIds:stageIds.slice(),classCode:'لجنة خ',duration:duration,
          periodNumber:periodNumber(record),specialCommittee:true
        });
      });
    });

    floorAssignments.forEach(function (assignment) {
      var date = dateKey(assignment && assignment.date);
      if (!dates.includes(date)) return;
      var periodId = val(assignment.periodId);
      // Resolve the saved duty from the prebuilt date/period index.
      var periodRecords = recordsByDatePeriod.get(date + '|' + periodId) || [];
      var hasCore = periodRecords.some(function (record) {
        return ['grade9','grade10','grade11'].includes(record.stageId);
      });
      var hasGrade12 = periodRecords.some(function (record) { return record.stageId === 'grade12'; });
      var assignedStages = Array.isArray(assignment.stageIds) ? assignment.stageIds :
        (assignment.stageId ? [assignment.stageId] : []);
      var assignedCore = assignedStages.some(function (stageId) {
        return ['grade9','grade10','grade11'].includes(String(stageId));
      });
      var assignedGrade12 = assignedStages.includes('grade12');
      var inScope = combinedScope ? true :
        grade12Scope ? ((hasGrade12 || assignedGrade12) && !(hasCore || assignedCore)) :
          ((hasCore || assignedCore) && !(hasGrade12 || assignedGrade12));
      if (!inScope) return;
      // External floor-monitor names are printed on the daily signature sheet
      // but are not teacher-directory records. Do not add them to workload,
      // fairness or hours rosters after hydration/backup restoration.
      var teacherId = val(assignment && assignment.teacherId);
      var externalFloorName = val(assignment && assignment.displayName);
      if (!teacherId || externalFloorName || teacherId.indexOf('manual-floor:') === 0 ||
          assignment.manualOnly === true) return;
      var person = maps.byId.get(teacherId);
      if (!person) return;
      var duty = ensureDuty(person,date);
      if (duty) duty.floorMonitor = true;
    });

    // The separately saved reserve ledger is visible in the report but never
    // contributes monitoring minutes or monitoring-day totals.
    reserveAssignments.forEach(function (assignment) {
      var date = dateKey(assignment && assignment.date);
      if (!date || !dates.includes(date)) return;
      var periodId = val(assignment.periodId);
      var periodRecords = recordsByDatePeriod.get(date + '|' + periodId) || [];
      if (!periodRecords.length) return;
      var teacherId = val(assignment.teacherId);
      if (!teacherId || assignment.manualOnly === true) return;
      var person = maps.byId.get(teacherId);
      if (!person) return;
      var duty = ensureDuty(person,date);
      if (!duty) return;
      duty.reserve = true;
      var periodRecord = periodRecords.find(function (record) {
        return periodNumber(record) > 0;
      }) || periodRecords[0];
      var number = periodNumber(periodRecord);
      if (!duty.reserveEntries.some(function (entry) { return entry.periodNumber === number; })) {
        duty.reserveEntries.push({ periodNumber:number });
      }
    });

    // Correction release days are shown as green workload markers. They are
    // never counted as committee-monitoring hours or unique actual supervision days.
    correctionRows.forEach(function (row) {
      var date = dateKey(row.releaseDate || row.savedReleaseDate || row.date);
      var rawGroupId = val(row.groupId);
      var legacyScienceGroupIds = ['science-physics','science-chemistry','science-biology','science-environmental'];
      // Older approved snapshots used one group ID per Science specialty. The
      // current release validator uses the unified "science" cohort ID.
      var groupId = legacyScienceGroupIds.includes(rawGroupId) ? 'science' : rawGroupId;
      var subjectFallback = val(row.subjectKey || row.subjectLabel || row.examLabel || row.subject);
      var sourceKeys = Array.isArray(row.subjectMatchKeys) ? row.subjectMatchKeys.filter(Boolean) : [];
      if (!sourceKeys.length && Array.isArray(row.matchSubjects)) sourceKeys = row.matchSubjects.filter(Boolean);
      if (!sourceKeys.length && subjectFallback) sourceKeys = [subjectFallback];
      var keys = [];
      sourceKeys.forEach(function (key) {
        var normalized = typeof normalizeTeacherExamSubject === 'function'
          ? normalizeTeacherExamSubject(key) : val(key);
        if (normalized && !keys.includes(normalized)) keys.push(normalized);
      });
      var stages = Array.isArray(row.stageIds) && row.stageIds.length ? row.stageIds :
        (row.stageId ? [row.stageId] : []);
      // Preserve legacy Biology-only approval when the subject is present only
      // in matchSubjects/subjectMatchKeys and not in the newer subjectLabel fields.
      var explicitScope = val(row.releaseScope);
      function scopeForSubject(subjectKey) {
        if (explicitScope) return explicitScope;
        if (rawGroupId === 'science-biology' && subjectKey === 'الأحياء') return 'legacy-biology';
        if (legacyScienceGroupIds.includes(rawGroupId)) return 'science-specialty';
        return '';
      }
      if (!date || !groupId || !keys.length || !stages.length) return;
      var tokens = new Set();
      stages.forEach(function (stageId) {
        keys.forEach(function (subjectKey) {
          var scope = scopeForSubject(subjectKey);
          tokens.add('__release__:' + groupId + '|' + stageId + '|' + subjectKey +
            (scope ? '|' + scope : ''));
        });
      });
      if (!tokens.size) return;
      var releaseMapForRow = {};
      releaseMapForRow[date] = tokens;
      maps.people.forEach(function (person) {
        var teacher = person.source || person;
        var releaseTeacher = correctionReleaseTeacherView(teacher);
        if (!printCorrectionRowMatchesTeacherSpecialty(teacher, row) ||
            !ConstraintValidator.isGradingReleaseDay(releaseTeacher, date, releaseMapForRow)) return;
        var duty = ensureDuty(person, date);
        if (!duty) return;
        var entryKey = val(row.key) || [groupId, stages.join('+'), keys.join('+')].join('|');
        if (duty.correctionEntries.some(function (entry) { return entry.key === entryKey; })) return;
        duty.correctionEntries.push({
          key:entryKey,
          subject:val(row.subjectLabel || row.subjectKey || row.examLabel || row.subject ||
            (keys.length === 1 ? keys[0] : row.groupLabel) || 'المادة'),
          stage:val(row.stageLabel || row.stageLabels && row.stageLabels.join(' + ') || '')
        });
      });
    });

    // Rank teachers by actual assigned supervision time, highest first.
    // Independently saved floor-monitor duty remains visible but does not inflate committee hours.
    var roster = Array.from(rosterByKey.values()).map(function (teacher) {
      var totalMinutes = 0, coreMinutes = 0, grade12Minutes = 0;
      var hasUnknownDuration = false, hasUnknownCoreDuration = false, hasUnknownGrade12Duration = false;
      var actualCount = 0;
      dates.forEach(function (date) {
        var duty = duties.get(personKey(teacher) + '|' + date);
        if (!duty || !duty.entries.length) return;
        // This report's "أيام المراقبة" counts committee assignments only.
        // Correction and floor-monitor cards remain visible in their day cells,
        // but neither creates a committee-supervision day.
        actualCount++;
        totalMinutes += duty.totalMinutes;
        coreMinutes += duty.coreMinutes || 0;
        grade12Minutes += duty.grade12Minutes || 0;
        if (duty.hasUnknownDuration) hasUnknownDuration = true;
        if (duty.hasUnknownCoreDuration) hasUnknownCoreDuration = true;
        if (duty.hasUnknownGrade12Duration) hasUnknownGrade12Duration = true;
      });
      teacher.actualMinutes = totalMinutes;
      teacher.coreMinutes = coreMinutes;
      teacher.grade12Minutes = grade12Minutes;
      teacher.equivalentMinutes = totalMinutes;
      teacher.hasUnknownActualDuration = hasUnknownDuration;
      teacher.hasUnknownCoreDuration = hasUnknownCoreDuration;
      teacher.hasUnknownGrade12Duration = hasUnknownGrade12Duration;
      teacher.actualDutyCount = actualCount;
      teacher.specialty = teacherSpecialty(teacher);
      return teacher;
    }).sort(function (a,b) {
      return b.actualMinutes-a.actualMinutes ||
        Number(a.order || 0)-Number(b.order || 0) ||
        a.name.localeCompare(b.name,'ar');
    });
    return {scope:combinedScope ? 'combined' : grade12Scope ? 'grade12' : 'core',roster:roster,dates:dates,duties:duties,records:records};
  }

  function hoursHtml(dateFilter) {
    var combined = hoursModel('combined',dateFilter);
    // Keep correction-day green visible in the actual print document as well as
    // in screen preview. Inline !important styles protect these semantic cells
    // from generic print resets and preserve a green edge if background printing
    // is disabled by the browser.
    function correctionCellStyle(corrections) {
      return Array.isArray(corrections) && corrections.length
        ? ' style="position:relative!important;isolation:isolate!important;overflow:hidden!important;background:#dcfce7!important;background-color:#dcfce7!important;background-image:linear-gradient(#dcfce7,#dcfce7)!important;box-shadow:inset 0 0 0 9999px #dcfce7!important;color:#166534!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;border:1px solid #16a34a!important;border-right:1.2mm solid #16a34a!important;"'
        : '';
    }
    // Draw the correction-day fill as vector artwork, not just a CSS background.
    // Browser print dialogs may omit CSS backgrounds even when print-color-adjust
    // is set. Inline SVG remains actual document content in the generated PDF.
    function correctionCellContent(markup, corrections) {
      if (!Array.isArray(corrections) || !corrections.length) return markup;
      return '<svg class="oh-print-green-fill" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true" focusable="false" style="position:absolute!important;inset:0!important;display:block!important;width:100%!important;height:100%!important;z-index:0!important;pointer-events:none!important;"><rect x="0" y="0" width="100" height="100" fill="#dcfce7"></rect></svg>' +
        '<div class="oh-correction-content" style="position:relative!important;z-index:1!important;">' + markup + '</div>';
    }
    function reportDuration(minutes) {
      if (!Number.isFinite(minutes) || minutes < 0) return 'غير مكتمل';
      var total = Math.round(minutes), hours = Math.floor(total / 60), mins = total % 60;
      if (!hours && !mins) return '0 دقيقة';
      if (!hours) return mins === 30 ? 'نصف ساعة' : mins + ' دقيقة';
      var hourText = hours === 1 ? 'ساعة' : hours === 2 ? 'ساعتان' : hours === 3 ? 'ثلاث ساعات' : hours === 4 ? 'أربع ساعات' : hours === 5 ? 'خمس ساعات' : hours === 6 ? 'ست ساعات' : hours <= 10 ? hours + ' ساعات' : hours + ' ساعة';
      if (!mins) return hourText;
      return hourText + (mins === 30 ? ' ونصف' : ' و' + mins + ' دقيقة');
    }
    if (!combined.dates.length) return '';
    var actualExamDayCount = uniqueDates(combined.records).length;
    var totalCommitteeMinutes = combined.roster.reduce(function (sum,teacher) {
      return sum + (Number(teacher.actualMinutes) || 0);
    },0);
    var hasIncompleteHours = combined.roster.some(function (teacher) {
      return teacher.hasUnknownActualDuration === true;
    });
    var grade12TeacherCount = combined.roster.filter(function (teacher) {
      return combined.dates.some(function (date) {
        var duty = combined.duties.get(personKey(teacher) + '|' + date);
        return !!(duty && duty.entries.some(function (entry) {
          return entry.stageId === 'grade12' ||
            (Array.isArray(entry.stageIds) && entry.stageIds.includes('grade12'));
        }));
      });
    }).length;
    var totalHoursLabel = hasIncompleteHours
      ? 'غير مكتمل'
      : (Math.round(totalCommitteeMinutes / 6) / 10).toFixed(1) + ' ساعة';
    var reportSettings = typeof ExamConfig !== 'undefined' && ExamConfig.HOURS_REPORT_SETTINGS
      ? ExamConfig.HOURS_REPORT_SETTINGS : null;
    var configuredQuota = Number(state && state.monitoringQuotaHours);
    var quotaHours = Number.isFinite(configuredQuota) && configuredQuota > 0
      ? configuredQuota : Number(reportSettings && reportSettings.defaultQuotaHours);
    var quotaMinutes = Number.isFinite(quotaHours) && quotaHours > 0 ? quotaHours * 60 : 0;
    var kpiStripHtml = '<div class="oh-kpis" aria-label="المؤشرات الإجمالية للكشف">' +
      '<div class="oh-kpi"><small>إجمالي المعلمين</small><strong>' + combined.roster.length + '</strong></div>' +
      '<div class="oh-kpi teal"><small>أيام الاختبارات</small><strong>' + actualExamDayCount + '</strong></div>' +
      '<div class="oh-kpi"><small>إجمالي ساعات المراقبة الفعلية</small><strong>' + esc(totalHoursLabel) + '</strong></div>' +
      '<div class="oh-kpi gold"><small>المكلفون بالثاني عشر (★)</small><strong>' + grade12TeacherCount + '</strong></div>' +
      '</div>';

    function pageHtml(model,title) {
      if (!model.dates.length || !model.roster.length) return '';
      var recordsByDate = new Map();
      model.records.forEach(function (record) {
        if (!recordsByDate.has(record.date)) recordsByDate.set(record.date, []);
        recordsByDate.get(record.date).push(record);
      });
      var headers = model.dates.map(function (date) {
          var first = (recordsByDate.get(date) || [])[0];
          return '<th class="oh-day-head"><span>' + esc(dayName(date,first && first.day)) +
            '</span><bdi dir="ltr">' + esc(displayDate(date)) + '</bdi></th>';
        }).join('');

      var rows = model.roster.map(function (teacher) {
          var cells = model.dates.map(function (date) {
            var duty = model.duties.get(personKey(teacher) + '|' + date);
            if (!duty) return '<td class="oh-empty-day" aria-label="لا يوجد تكليف"></td>';
            var corrections = Array.isArray(duty.correctionEntries) ? duty.correctionEntries : [];
            if (!duty.entries.length) {
              var correctionMarkup = corrections.length
                ? '<strong class="oh-correction-label">تصحيح</strong>' + corrections.map(function (entry) {
                    return '<small class="oh-correction-entry">' + esc(entry.subject) +
                      (entry.stage ? ' — ' + esc(entry.stage) : '') + '</small>';
                  }).join('')
                : '';
              var floorMarkup = duty.floorMonitor
                ? '<strong class="oh-floor-monitor">مراقبة الدور</strong>'
                : '';
              var reserveMarkup = duty.reserve
                ? '<strong class="oh-reserve-monitor">احتياط</strong>'
                : '';
              var markerCount = (corrections.length ? 1 : 0) +
                (duty.floorMonitor ? 1 : 0) + (duty.reserve ? 1 : 0);
              if (!markerCount) return '<td class="oh-empty-day" aria-label="لا يوجد تكليف"></td>';
              if (markerCount > 1) {
                return '<td class="oh-mixed-duty-day' + (corrections.length ? ' has-correction' : '') + '"' +
                  (corrections.length ? ' data-correction-day="true"' : '') +
                  correctionCellStyle(corrections) + '>' +
                  correctionCellContent(correctionMarkup + floorMarkup + reserveMarkup, corrections) + '</td>';
              }
              if (corrections.length) return '<td class="oh-correction-day" data-correction-day="true"' +
                correctionCellStyle(corrections) + '>' + correctionCellContent(correctionMarkup, corrections) + '</td>';
              if (duty.floorMonitor) return '<td class="oh-floor-day">' + floorMarkup + '</td>';
              return '<td class="oh-reserve-day">' + reserveMarkup + '</td>';
            }
            var labels = duty.entries.map(function (entry) {
              var label = entry.specialCommittee ? 'لجنة خ' :
                (entry.committeeNum ? 'لجنة ' + esc(entry.committeeNum) : '') +
                  (entry.classCode ? ' (' + esc(entry.classCode) + ')' : '');
              var entryDuration = entry.duration === null
                ? 'المدة غير مكتملة' : reportDuration(entry.duration);
              var secondPeriodMark = entry.periodNumber === 2
                ? ' <bdi class="oh-period-mark" dir="rtl">ف <span dir="ltr">2</span></bdi>' : '';
              var isGrade12Entry = entry.stageId === 'grade12' ||
                (Array.isArray(entry.stageIds) && entry.stageIds.includes('grade12'));
              var entryClass = isGrade12Entry ? 'oh-duty-entry oh-grade12-entry' :
                (entry.periodNumber === 2 ? 'oh-duty-entry oh-period2-entry' : 'oh-duty-entry oh-period1-entry');
              return '<span class="' + entryClass + '"><strong>' + label + secondPeriodMark + '</strong><small>' +
                esc(entryDuration) + '</small></span>';
            }).filter(Boolean).join('');
            var dutyMarkup = '<div class="oh-duty">' + labels +
              corrections.map(function (entry) {
                return '<small class="oh-correction-entry">تصحيح — ' + esc(entry.subject) +
                  (entry.stage ? ' — ' + esc(entry.stage) : '') + '</small>';
              }).join('') +
              (duty.floorMonitor ? '<small class="oh-floor-monitor">مراقبة الدور (تكليف مستقل)</small>' : '') +
              (duty.reserve ? '<small class="oh-reserve-monitor">احتياط (تكليف مستقل)</small>' : '') +
              '</div>';
            return '<td class="oh-duty-day' + (corrections.length ? ' has-correction' : '') +
              (duty.floorMonitor ? ' has-floor-monitor' : '') +
              (duty.reserve ? ' has-reserve' : '') + '"' +
              (corrections.length ? ' data-correction-day="true"' : '') +
              correctionCellStyle(corrections) + '>' +
              correctionCellContent(dutyMarkup, corrections) + '</td>';
          }).join('');

          var duties = model.dates.map(function (date) {
            return model.duties.get(personKey(teacher) + '|' + date);
          }).filter(Boolean);
          var actual = duties.filter(function (duty) { return duty.entries.length > 0; });
          var unknownCore = actual.some(function (duty) { return duty.hasUnknownCoreDuration; });
          var unknownGrade12 = actual.some(function (duty) { return duty.hasUnknownGrade12Duration; });
          var unknown = unknownCore || unknownGrade12;
          var coreMinutes = actual.reduce(function (sum,duty) { return sum + (duty.coreMinutes || 0); },0);
          var grade12Minutes = actual.reduce(function (sum,duty) { return sum + (duty.grade12Minutes || 0); },0);
          var coreTotal = unknownCore ? 'غير مكتمل' : reportDuration(coreMinutes);
          var hasGrade12Duty = actual.some(function (duty) {
            return duty.entries.some(function (entry) {
              return entry.stageId === 'grade12' ||
                (Array.isArray(entry.stageIds) && entry.stageIds.includes('grade12'));
            });
          });
          var grade12Mark = hasGrade12Duty ? '✓' : '–';
          var equivalentTotal = unknown ? 'غير مكتمل' : reportDuration(coreMinutes + grade12Minutes);
          var progressWidth = !unknown && quotaMinutes > 0
            ? Math.max(0,Math.min(100,Math.round(((coreMinutes + grade12Minutes) / quotaMinutes) * 100)))
            : 0;
          var progressTone = quotaMinutes > 0 && coreMinutes + grade12Minutes >= quotaMinutes
            ? ' is-complete' : (quotaMinutes > 0 && coreMinutes + grade12Minutes >= quotaMinutes * .85 ? ' is-near' : '');
          var progressMarkup = unknown
            ? '<small class="oh-total-progress-note">المدة غير مكتملة</small>'
            : '<span class="oh-total-progress' + progressTone + '" aria-hidden="true"><i style="width:' + progressWidth + '%"></i></span>';
          return '<tr><td class="oh-index">' + (model.roster.indexOf(teacher)+1) +
            '</td><td class="oh-teacher"><strong class="oh-teacher-name">' + esc(teacher.name) +
            '</strong><small class="oh-specialty">' + esc(teacher.specialty || teacherSpecialty(teacher)) +
            '</small></td>' + cells +
            '<td class="oh-days">' + actual.length + '</td>' +
            '<td class="oh-core-total">' + esc(coreTotal) + '</td>' +
            '<td class="oh-grade12-total"><span class="oh-grade12-mark ' + (hasGrade12Duty ? 'is-yes' : 'is-no') +
            '" aria-label="' + (hasGrade12Duty ? 'يراقب الثاني عشر' : 'لا يراقب الثاني عشر') + '">' + grade12Mark + '</span></td>' +
            '<td class="oh-total"><strong>' + esc(equivalentTotal) + '</strong>' + progressMarkup + '</td></tr>';
        }).join('');

      var reportLegendHtml = '<div class="oh-report-legend" aria-label="ترميز المهام">' +
        '<span class="correction">تصحيح</span>' +
        '<span class="period-one">مراقبة الفترة الأولى</span>' +
        '<span class="period-two">مراقبة الفترة الثانية</span>' +
        '<span class="grade12">تكليف الصف الثاني عشر</span>' +
        '<span class="floor">مراقبة الدور</span>' +
        '<span class="reserve">احتياط</span>' +
        '<span class="period-two-code">ف 2 = الفترة الثانية</span>' +
        '</div>';
      return '<section class="oh-page oh-hours-document">' + officialHeaderHtml(
        title,termLabel(),
        'إدارة الكنترول والاختبارات<br>تاريخ الطباعة: ' + esc(printDateToday())
      ) + kpiStripHtml + reportLegendHtml +
        '<table class="oh-table"><thead><tr><th class="oh-index-head">م</th><th class="oh-teacher-head">اسم المعلم</th>' +
        headers + '<th class="oh-days-head">أيام المراقبة</th>' +
        '<th class="oh-core-head">ساعات المراقبة (9–11)</th>' +
        '<th class="oh-grade12-head">مراقبة الثاني عشر</th>' +
        '<th class="oh-total-head">إجمالي الساعات</th></tr></thead><tbody>' +
        rows + '</tbody></table></section>';
    }

    return pageHtml(combined,'كشف رصد ساعات المراقبة الفعلية');
  }

  function summaryModel(dateFilter) {
    // Include every official stage date from the live timetable. Never bake a
    // particular academic year's Grade 12 exam dates into the print model.
    var records = activeRecords(dateFilter).filter(function (item) {
      return ['grade9','grade10','grade11','grade12'].includes(item.stageId);
    });
    var groups = new Map();
    records.forEach(function (record) {
      var period = periodNumber(record);
      var schedulePeriodLabel = typeof getExamPeriodLabel === 'function'
        ? val(getExamPeriodLabel(record)) : '';
      var displayPeriod = schedulePeriodLabel || periodLabel(period) ||
        ((record.start && record.end) ? 'الفترة ' + val(record.start) + '–' + val(record.end) : '');
      var subject = val(preciseSubject(record));
      var key = [record.date,record.stageId,period,record.start,record.end,subject].join('|');
      if (!groups.has(key)) groups.set(key,{
        date:record.date,day:dayName(record.date,record.day),stageId:record.stageId,
        grade:gradeName(record.stageId,record),periodNumber:period,period:displayPeriod,
        start:val(record.start),end:val(record.end),subject:subject,classes:[],committees:[]
      });
      var group = groups.get(key), code = printClassLabel(record), committee = val(record.committeeNum);
      if (code && !group.classes.includes(code)) group.classes.push(code);
      if (committee && !group.committees.includes(committee)) group.committees.push(committee);
    });

    return Array.from(groups.values()).map(function (group) {
      group.classes.sort(function (a,b) { return a.localeCompare(b,'en',{numeric:true}); });
      group.committees.sort(function (a,b) { return Number(a)-Number(b); });
      group.committeeCount = group.committees.length;
      return group;
    }).sort(function (a,b) {
      var order = ['grade9','grade10','grade11','grade12'];
      return a.date.localeCompare(b.date) || order.indexOf(a.stageId)-order.indexOf(b.stageId) ||
        a.periodNumber-b.periodNumber || a.start.localeCompare(b.start) ||
        a.subject.localeCompare(b.subject,'ar');
    });
  }

  function summaryHtml(dateFilter) {
    var model = summaryModel(dateFilter);
    if (!model.length) return '';
    var byDate = new Map();
    model.forEach(function(item) {
      if (!byDate.has(item.date)) byDate.set(item.date,[]);
      byDate.get(item.date).push(item);
    });
    var body = Array.from(byDate.entries()).map(function(entry) {
      var date = entry[0], groups = entry[1];
      var rows = groups.map(function(item,index) {
        var classes = item.classes.join('، ');
        var subject = esc(item.subject);
        if (item.stageId === 'grade11' && classes) subject += ' (' + esc(classes) + ')';
        var periodText = item.period || 'الفترة غير محددة في الجدول';
        var periodClass = item.periodNumber === 2
          ? 'period-badge period-second'
          : item.periodNumber === 1 ? 'period-badge period-first' : 'period-badge';
        var committees = committeeRangeLabel(item.committees);
        var startTime = item.start, endTime = item.end;
        var startMinutes = timeMinutes(startTime), endMinutes = timeMinutes(endTime);
        // Normalize stored bounds so every displayed range reads start-to-end.
        if (startMinutes !== null && endMinutes !== null && startMinutes > endMinutes) {
          var swapTime = startTime; startTime = endTime; endTime = swapTime;
        }
        var time = startTime && endTime
          ? '<bdi class="summary-time-range" dir="ltr">' + esc(startTime) + ' - ' + esc(endTime) + '</bdi>'
          : 'غير مسجل';
        return '<tr>' + (index === 0
          ? '<td class="summary-date" rowspan="' + groups.length + '"><strong>' + esc(item.day) +
            '</strong><bdi class="summary-date-value" dir="rtl">' + esc(displayDate(date)) + '</bdi></td>' : '') +
          '<td class="summary-grade">' + esc(item.grade) + '</td>' +
          '<td class="summary-period"><span class="' + periodClass + '">' + esc(periodText) +
            '</span></td><td class="summary-subject">' + subject + '</td>' +
          '<td class="summary-committees">' + esc(committees) +
            '<small>(' + item.committeeCount + ' لجنة)</small></td>' +
          '<td class="summary-time">' + time + '</td></tr>';
      }).join('');
      return '<tbody class="summary-day-group">' + rows + '</tbody>';
    }).join('');
    return '<section class="summary-page">' + officialHeaderHtml(
      'ملخص جدول الاختبارات واللجان حسب الصفوف والفترات',
      termLabel(),
      'إدارة الكنترول والاختبارات<br>تاريخ الطباعة: ' + esc(printDateToday())
    ) + '<table class="summary-table"><thead><tr><th>اليوم والتاريخ</th><th>الصف</th><th>الفترة</th>' +
      '<th>المادة الاختبارية</th><th>اللجان المختبرة</th><th>الوقت (من - إلى)</th></tr></thead>' +
      body + '</table></section>';
  }

  function printCss() {
    var fontBase = new URL('./assets/fonts/noto-sans-arabic/', root.location.href).href;
    var fontVersion = '?v=20261218-noto-local-1';
    var localFontFaces = [500,600,700,800].map(function (weight) {
      var arabicUrl = fontBase + 'noto-sans-arabic-arabic-' + weight + '-normal.woff2' + fontVersion;
      var latinUrl = fontBase + 'noto-sans-arabic-latin-' + weight + '-normal.woff2' + fontVersion;
      return "@font-face{font-family:'Noto Sans Arabic';font-style:normal;font-weight:" + weight +
        ";font-display:swap;src:url('" + arabicUrl + "') format('woff2');unicode-range:U+0600-06FF,U+0750-077F,U+0870-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FEFF,U+10E60-10E7E,U+1EE00-1EEFF;}" +
        "@font-face{font-family:'Noto Sans Arabic';font-style:normal;font-weight:" + weight +
        ";font-display:swap;src:url('" + latinUrl + "') format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}";
    }).join('');
    return [
      localFontFaces,
      '@media screen{#'+ROOT_ID+'{display:none!important;}}',
      'body.exam-official-print-mode{margin:0!important;padding:0!important;background:#fff!important;}',
      '#'+ROOT_ID+'{font-family:"Times New Roman",serif!important;color:#000!important;background:#fff!important;direction:rtl;}',
      '#'+ROOT_ID+' *{box-sizing:border-box;font-family:"Times New Roman",serif!important;color:#000!important;}',
      '#'+ROOT_ID+' h1{font-size:15pt;text-align:center;font-weight:700;margin:0 0 1mm;}#'+ROOT_ID+' .op-page h1,#'+ROOT_ID+' .os-page h1{font-size:16pt;}#'+ROOT_ID+' .summary-page h1{font-size:15.5pt;}',
      '#'+ROOT_ID+' .official-header{display:flex;justify-content:space-between;align-items:stretch;gap:2mm;border:1pt solid #111;border-bottom:2pt solid #111;padding:2mm;margin-bottom:3mm;direction:rtl;background:#f7f9fb!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-page .official-header,#'+ROOT_ID+' .oh-page .official-header{padding-bottom:1.6mm;margin-bottom:2.1mm;}',
      '#'+ROOT_ID+' .os-page{font-family:"Times New Roman",serif!important;color:#000;background:#fff;direction:rtl;}',
      '#'+ROOT_ID+' .os-page .official-header{border:1.5px solid #000;padding:2mm 3mm;margin-bottom:2.5mm;background:#fff!important;}',
      '#'+ROOT_ID+' .os-page .header-right{width:28%;font-size:11pt;text-align:right;white-space:normal;}',
      '#'+ROOT_ID+' .os-page .header-left{width:30%;font-size:10.5pt;text-align:center;direction:rtl;display:flex;align-items:center;justify-content:center;}',
      '#'+ROOT_ID+' .os-page .header-center{width:42%;flex:none;background:#fff!important;border:0;}',
      '#'+ROOT_ID+' .os-page .os-table .sig-committee{width:13%;font-weight:700;}',
      '#'+ROOT_ID+' .os-page .os-table .sig-grade{width:9%;direction:rtl;}',
      '#'+ROOT_ID+' .os-page .os-table .sig-subject{width:20%;}',
      '#'+ROOT_ID+' .os-page .os-table .sig-invigilators{width:36%;padding:0;}',
      '#'+ROOT_ID+' .os-page .os-table .sig-signatures{width:22%;padding:0;}',
      '#'+ROOT_ID+' .os-page .os-table tbody tr{height:auto;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .os-page .official-header{display:flex;direction:rtl;align-items:center;gap:1mm;padding:1.5mm 2mm;margin-bottom:2mm;}',
      '#'+ROOT_ID+' .os-page .header-right{width:38%;flex:0 0 38%;display:flex!important;flex-direction:column!important;align-items:stretch!important;justify-content:center;font-size:8.2pt;line-height:1.25;text-align:right;white-space:normal;}',
      '#'+ROOT_ID+' .os-page .header-right>.sig-header-line{display:block!important;width:100%;white-space:nowrap;}',
      '#'+ROOT_ID+' .os-page .header-right>.sig-school-name{display:block!important;width:100%;font-size:7.6pt;line-height:1.25;text-align:right;white-space:nowrap;}',
      '#'+ROOT_ID+' .os-page .header-center{width:32%;flex:0 0 32%;min-width:0;padding:0 1mm;text-align:center;}',
      '#'+ROOT_ID+' .os-page .header-left{width:30%;flex:0 0 30%;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;text-align:right;font-size:8.2pt;line-height:1.35;}',
      '#'+ROOT_ID+' .os-page .header-center h1{font-size:12.5pt;margin:0 0 1mm;text-decoration:none;white-space:normal;}',
      '#'+ROOT_ID+' .os-page .sig-period-heading{font-size:10pt;margin:0;padding:.5mm 2mm;border:0;border-radius:0;background:transparent!important;}',
      '#'+ROOT_ID+' .os-page .sig-date-line{margin-top:1mm;font-size:8pt;font-weight:700;white-space:nowrap;}',
      '#'+ROOT_ID+' .os-page .sig-date-value{direction:ltr;unicode-bidi:isolate;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table{margin-bottom:1mm;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table{break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table tr{break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table th{font-size:10.5pt;padding:1mm .7mm;border:1px solid #334155;font-weight:800;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table td{font-size:12pt;padding:.35mm .6mm;border-left:.7px solid #64748b;border-right:.7px solid #64748b;border-bottom:.55px solid #94a3b8;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-committee,#'+ROOT_ID+' .os-page .sig-signature-table .sig-grade{font-size:14pt!important;font-weight:900;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-subject{font-size:12.5pt!important;font-weight:700;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .split-row{font-size:14pt!important;font-weight:800;line-height:1.05!important;}',
      '#'+ROOT_ID+' .os-page .sig-single-row{display:flex;align-items:center;justify-content:center;min-height:11.8mm!important;height:11.8mm!important;padding:.3mm .8mm!important;line-height:1.02!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .sig-single-row{font-size:14pt!important;font-weight:800;text-align:right;justify-content:flex-start;}',
      '#'+ROOT_ID+' .os-page .sig-signatures .sig-single-signature{border:0!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-committee-row td{border-bottom:1.7px solid #334155;}',
      '#'+ROOT_ID+' .os-page .sig-row-even td{background:#f8fafc!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .os-page .sig-row-odd td{background:#fff!important;}',
      '#'+ROOT_ID+' .os-page .sig-grade-pair{display:inline-block;direction:ltr!important;unicode-bidi:bidi-override!important;white-space:nowrap;font-weight:800;}',
      '#'+ROOT_ID+' .os-page .sig-grade-pair span{direction:ltr!important;unicode-bidi:bidi-override!important;}',
      '#'+ROOT_ID+' .os-page .sig-school-name{display:inline;white-space:nowrap;}#'+ROOT_ID+' .os-page .sig-school-range{display:inline-block;direction:ltr!important;unicode-bidi:bidi-override!important;white-space:nowrap;margin-inline-start:1mm;font-weight:800;}',
      '#'+ROOT_ID+' .os-page .sig-special-label{text-align:center;font-weight:800;font-size:9pt;background:#f1f5f9!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .split-row,#'+ROOT_ID+' .os-page .sig-signatures .split-row{min-height:4.6mm!important;height:auto!important;padding:.2mm .8mm!important;line-height:1.02!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-section{margin-top:2mm;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .os-page .floor-duty-title{font-size:9pt;font-weight:800;padding:1mm 2mm;background:#1e293b!important;color:#fff!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table{margin:0;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table th,#'+ROOT_ID+' .os-page .floor-duty-table td{font-size:12pt;padding:.8mm 1mm;height:8.5mm;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table .floor-index{width:8%;text-align:center;font-weight:800;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table .floor-name{width:68%;text-align:right;padding:.5mm 1mm;font-family:"Noto Sans Arabic",sans-serif;font-size:12.2pt;font-weight:600;line-height:1.15;box-sizing:border-box;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table .floor-signature{width:24%;}',
      '#'+ROOT_ID+' .os-page .os-approvals{grid-template-columns:repeat(2,minmax(0,1fr));gap:8mm;margin-top:2mm;padding:1.5mm 2mm;font-size:8.5pt;}',
      '#'+ROOT_ID+' .os-page .os-approvals .approval-line{margin-top:5mm;border-bottom:1px dotted #334155;min-height:5mm;}',
      '#'+ROOT_ID+' .os-page .split-row{height:auto;min-height:9mm;line-height:1.3;padding:4px 8px;white-space:normal;overflow-wrap:anywhere;word-break:break-word;display:flex;align-items:center;text-align:right;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .split-row:first-child,#'+ROOT_ID+' .os-page .sig-signatures .split-row:first-child{border-bottom:1px solid #000;}',
      '#'+ROOT_ID+' .os-page .duty-section{margin-top:5mm;break-inside:avoid;page-break-inside:avoid;font-size:11pt;}',
      '#'+ROOT_ID+' .os-page .duty-heading{font-weight:700;font-size:11.5pt;text-decoration:underline;margin-bottom:2mm;text-align:right;}',
      '#'+ROOT_ID+' .os-page .duty-list{margin:0;padding-right:5mm;line-height:1.65;font-weight:700;}',
      '#'+ROOT_ID+' .os-page .section-title{display:none!important;}',
      '#'+ROOT_ID+' .os-page .os-approvals{display:flex!important;justify-content:space-between;gap:4mm;margin-top:5mm;padding:3mm 2mm;border:1px solid #000;font-size:9.5pt;font-weight:700;break-inside:avoid;page-break-inside:avoid;}#'+ROOT_ID+' .os-page .os-approvals>div{flex:1;display:flex;flex-direction:column;gap:3mm;text-align:center;}#'+ROOT_ID+' .os-page .approval-line{display:block;min-height:8mm;border-bottom:1px dotted #000;}#'+ROOT_ID+' .os-page .sig-daily-stats{font-size:9pt;font-weight:700;margin-top:1mm;text-align:center;}',
      '#'+ROOT_ID+' .os-page .floor-duty-title{display:block!important;font-size:12pt;font-weight:800;margin:2mm 0 1mm;background:#ececec!important;color:#111!important;border:1px solid #000;padding:1mm 2mm;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table{display:table!important;width:100%;margin-top:1mm;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table thead{display:table-header-group!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table tr{break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table th,#'+ROOT_ID+' .os-page .floor-duty-table td{padding:.8mm 1mm;height:8.5mm;}',
      '#'+ROOT_ID+' .os-page .reserve-duty-table th,#'+ROOT_ID+' .os-page .reserve-duty-table td{font-size:10pt!important;padding:.5mm .6mm!important;height:auto!important;}',
      '#'+ROOT_ID+' .os-page .reserve-duty-table .floor-name{width:68%!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:12.2pt!important;font-weight:600!important;line-height:1.15!important;padding:.5mm 1mm!important;box-sizing:border-box!important;white-space:normal;overflow-wrap:anywhere;}',
      '#'+ROOT_ID+' .os-page .signature-duty-grid{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;grid-auto-flow:row!important;align-items:start!important;gap:2mm!important;width:100%!important;margin:2.5mm 0 0!important;direction:rtl!important;flex:0 0 auto!important;min-width:0!important;}',
      '#'+ROOT_ID+' .os-page .signature-duty-grid>.reserve-duty-section{grid-column:1!important;}#'+ROOT_ID+' .os-page .signature-duty-grid>.floor-monitor-duty-section{grid-column:2!important;}',
      '#'+ROOT_ID+' .os-page .signature-duty-grid>.floor-duty-section{display:flex!important;flex:0 0 auto!important;flex-direction:column!important;align-self:start!important;width:100%!important;min-width:0!important;height:auto!important;min-height:0!important;margin:0!important;break-inside:avoid!important;page-break-inside:avoid!important;}',
      '#'+ROOT_ID+' .os-page .signature-duty-grid .floor-duty-title{height:7mm!important;min-height:7mm!important;max-height:7mm!important;display:flex!important;align-items:center!important;justify-content:center!important;margin:0!important;padding:1mm 1mm!important;font-size:10pt!important;font-weight:700!important;text-align:center!important;}',
      '#'+ROOT_ID+' .os-page .signature-duty-grid .floor-duty-table{display:table!important;flex:0 0 auto!important;width:100%!important;height:auto!important;min-width:0!important;table-layout:fixed!important;margin:0!important;border-collapse:collapse!important;direction:rtl!important;}',
      '#'+ROOT_ID+' .os-page .signature-duty-grid .floor-duty-table th{height:auto!important;padding:.5mm .6mm!important;font-size:10pt!important;line-height:1.12!important;white-space:normal!important;}',
      '#'+ROOT_ID+' .os-page .signature-duty-grid .floor-duty-table td{height:auto!important;padding:.55mm .6mm!important;font-size:10pt!important;line-height:1.15!important;vertical-align:middle!important;}',
      '#'+ROOT_ID+' .os-page .signature-duty-grid .floor-duty-table tr{height:auto!important;min-height:0!important;}',
      '#'+ROOT_ID+' .os-page .signature-duty-grid .floor-duty-table .floor-index{width:8%!important;padding:.5mm .3mm!important;font-size:10pt!important;font-weight:700!important;text-align:center!important;}',
      '#'+ROOT_ID+' .os-page .signature-duty-grid .floor-duty-table .floor-name{width:68%!important;padding:.5mm 1mm!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:12.2pt!important;font-weight:600!important;line-height:1.15!important;text-align:right!important;white-space:normal!important;overflow-wrap:anywhere!important;box-sizing:border-box!important;}',
      '#'+ROOT_ID+' .os-page .signature-duty-grid .floor-duty-table .floor-signature{width:24%!important;}',
      '@media print{#'+ROOT_ID+' .os-page .signature-duty-grid{break-inside:avoid!important;page-break-inside:avoid!important;}#'+ROOT_ID+' .os-page .signature-duty-grid>.floor-duty-section{break-inside:avoid!important;page-break-inside:avoid!important;}}',
      '#'+ROOT_ID+' .os-page{break-inside:avoid;page-break-inside:avoid;}',

      '#'+ROOT_ID+' .os-page .os-table th{background:#efefef!important;color:#000!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .os-page .header-center h1{text-decoration:underline;}#'+ROOT_ID+' .os-page .header-center p{font-size:12pt;}',
      '#'+ROOT_ID+' .os-page .sig-period-heading{display:inline-block;align-self:center;margin:1mm auto 1.5mm;padding:1mm 8mm;border:1px solid #555;border-radius:2mm;background:#fff2a8!important;font-size:13pt;font-weight:800;text-align:center;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .header-right,#'+ROOT_ID+' .header-left{font-size:11pt;font-weight:700;line-height:1.4;width:27%;display:flex;align-items:center;}#'+ROOT_ID+' .om-page .header-right,#'+ROOT_ID+' .om-page .header-left{font-size:12pt;}#'+ROOT_ID+' .oh-page .header-right,#'+ROOT_ID+' .oh-page .header-left{font-size:11.5pt;}',
      '#'+ROOT_ID+' .header-center{text-align:center;flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;background:#dce6ef!important;border:1px solid #8b9bab;padding:1.2mm 2mm;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .header-center p{font-size:11pt;margin:0;font-weight:700;}#'+ROOT_ID+' .op-page .header-center p{font-size:11.5pt;}',
      '#'+ROOT_ID+' .header-left{text-align:left;}',
      '#'+ROOT_ID+' .header-right{width:30%;font-size:9.5pt;line-height:1.3;white-space:nowrap;}#'+ROOT_ID+' .header-left{width:23%;}',
      '#'+ROOT_ID+' table{width:100%;border-collapse:collapse;table-layout:fixed;}',
      '#'+ROOT_ID+' th,#'+ROOT_ID+' td{border:1px solid #000;padding:1.2mm 1mm;text-align:center;vertical-align:middle;overflow-wrap:anywhere;}',
      '#'+ROOT_ID+' th{background:#dce6ef!important;font-weight:700;font-size:9.5pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' td{font-size:8.8pt;}',
      '#'+ROOT_ID+' .op-page{direction:rtl;width:100%;}',
      '#'+ROOT_ID+' .grade-block{margin-bottom:4mm;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .grade-banner{display:flex;justify-content:space-between;align-items:center;background:#dce6ef!important;border:1.5px solid #000;border-bottom:0;padding:1.8mm 2.6mm;font-size:13pt;font-weight:700;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .op-table th,#'+ROOT_ID+' .op-table td{padding:1.6mm 2mm;font-size:11pt;}#'+ROOT_ID+' .op-table th{font-size:11pt;}',
      '#'+ROOT_ID+' .op-table .op-day{width:23mm;}#'+ROOT_ID+' .op-table .op-date{width:28mm;}',
      '#'+ROOT_ID+' .op-table .op-committees{width:36mm;font-weight:700;}#'+ROOT_ID+' .op-table .op-time{width:34mm;white-space:nowrap;}',
      '#'+ROOT_ID+' .op-table .op-subject{text-align:right;font-weight:700;padding-right:2.5mm;}',
      '#'+ROOT_ID+' .op-table tbody tr{break-inside:avoid;page-break-inside:avoid;}','#'+ROOT_ID+' .op-table tbody tr{height:12mm;}','#'+ROOT_ID+' .grade-block{margin-bottom:6mm;}',
      '#'+ROOT_ID+' .op-footer,#'+ROOT_ID+' .footer-sign{display:flex;justify-content:space-between;gap:2mm;margin-top:4mm;font-size:11pt;font-weight:700;}',
      '#'+ROOT_ID+' .footer-sign{padding:0 5mm;}#'+ROOT_ID+' .om-page .footer-sign,#'+ROOT_ID+' .oh-page .footer-sign{margin-top:2.65mm;}',
      '#'+ROOT_ID+' .om-page{direction:rtl;width:100%;height:188mm;min-height:188mm;max-height:188mm;box-sizing:border-box;display:flex;flex-direction:column;break-inside:avoid;page-break-inside:avoid;page-break-after:always;break-after:page;color:#000;background:#fff;}',
      '#'+ROOT_ID+' .om-sheet-header{display:flex;justify-content:space-between;align-items:center;gap:2mm;border-bottom:1.5pt solid #000;padding:0 0 1.5mm;margin-bottom:1.5mm;}',
      '#'+ROOT_ID+' .om-sheet-right{width:25%;font-size:9pt;font-weight:700;line-height:1.3;text-align:right;white-space:nowrap;}',
      '#'+ROOT_ID+' .om-sheet-center{flex:1;min-width:0;text-align:center;}',
      '#'+ROOT_ID+' .om-sheet-center h1{font-size:12pt!important;font-weight:700;margin:0 0 .6mm;line-height:1.2;}',
      '#'+ROOT_ID+' .om-sheet-meta{font-size:8.5pt;font-weight:700;line-height:1.25;}',
      '#'+ROOT_ID+' .om-sheet-left{width:23%;font-size:8.5pt;font-weight:700;line-height:1.3;text-align:left;}',
      '#'+ROOT_ID+' .om-sheet-legend{display:flex;justify-content:space-between;align-items:center;gap:2mm;flex-wrap:wrap;font-size:7.5pt;font-weight:700;margin:0 0 1.5mm;padding:1mm 2mm;border:.6pt solid #000;background:#f7f7f7!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-legend-box{display:inline-block;width:3mm;height:3mm;border:.5pt solid #000;vertical-align:middle;margin-left:1mm;}',
      '#'+ROOT_ID+' .om-duty-key{background:#f0f0f0!important;}#'+ROOT_ID+' .om-monitor-key{background:#d4d4d4!important;}',
      '#'+ROOT_ID+' .om-matrix-table{width:100%;height:auto;flex:0 0 auto;border-collapse:collapse;table-layout:fixed;font-size:7.5pt;}',
      '#'+ROOT_ID+' .om-matrix-table th,#'+ROOT_ID+' .om-matrix-table td{box-sizing:border-box;border:.7pt solid #000;text-align:center;vertical-align:middle;padding:.55mm .45mm;overflow-wrap:anywhere;word-wrap:break-word;line-height:1.15;white-space:normal;}',
      '#'+ROOT_ID+' .om-matrix-table thead{display:table-header-group;}#'+ROOT_ID+' .om-matrix-table tbody tr{height:6.5mm;max-height:6.5mm;break-inside:avoid;page-break-inside:avoid;}#'+ROOT_ID+' .om-matrix-table tbody td{padding:0 .45mm;height:6.5mm;max-height:6.5mm;overflow:hidden;}#'+ROOT_ID+' .om-page:last-child{page-break-after:auto;break-after:auto;}',
      '#'+ROOT_ID+' .om-matrix-table tbody tr{break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .om-matrix-table thead th{background:#e6e6e6!important;font-size:8.5pt;font-weight:700;padding:1mm .5mm;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-matrix-table .om-teacher-head,#'+ROOT_ID+' .om-matrix-table .om-teacher{width:27mm;text-align:right;padding-right:1mm;font-size:7pt;font-weight:700;white-space:normal;overflow-wrap:normal;word-break:normal;line-height:1.05;}',
      '#'+ROOT_ID+' .om-matrix-table .day-head{font-size:8pt;line-height:1.15;}',
      '#'+ROOT_ID+' .om-matrix-table .day-head span,#'+ROOT_ID+' .om-matrix-table .day-head bdi,#'+ROOT_ID+' .om-matrix-table .day-head small{display:block;}',
      '#'+ROOT_ID+' .om-matrix-table .day-head small{font-size:6.5pt;font-weight:600;margin-top:.4mm;}',
      '#'+ROOT_ID+' .om-matrix-table tbody tr td.om-assigned-cell{background:#d9d9d9!important;font-weight:700;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-matrix-table .om-monitor-cell{background:transparent!important;}',
      '#'+ROOT_ID+' .om-matrix-table .om-monitor-cell{padding:0!important;}',
      '#'+ROOT_ID+' .om-floor-indicator{display:inline-block;font-size:6pt;line-height:1;color:#000!important;font-weight:900;}',
      '#'+ROOT_ID+' .om-legend-floor{display:inline-block;font-size:7pt;color:#000!important;font-weight:900;margin-left:.7mm;}',
      '#'+ROOT_ID+' .om-legend-period{display:inline-block;font-size:6pt;line-height:1;border:.5pt solid #555;padding:0 .6mm;margin-left:.7mm;}',
      '#'+ROOT_ID+'  .om-correction-key{background:#e4e4e4!important;}',
      '#'+ROOT_ID+'  .om-monitor-key{background:#d8d8d8!important;}',
      '#'+ROOT_ID+'  .om-duty-key{background:#f0f0f0!important;}',
      '#'+ROOT_ID+' .om-matrix-table tbody tr td.om-correction-cell{background:#e4e4e4!important;color:#000!important;font-weight:800;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-duty-entry{display:flex;position:relative;flex-direction:row;align-items:center;justify-content:flex-start;gap:.2mm;width:100%;min-height:0;height:100%;padding:0;}',
      '#'+ROOT_ID+' .om-duty-subject{display:block;font-size:7.2pt;font-weight:700;}#'+ROOT_ID+' .om-duty-committee{display:inline-flex;font-size:5.2pt;font-weight:900;}',
      '#'+ROOT_ID+' .om-vertical-pair{display:inline-flex;flex-direction:row;align-items:center;justify-content:center;gap:.45mm;direction:rtl;white-space:nowrap;vertical-align:middle;}#'+ROOT_ID+' .om-vertical-label{display:inline-block;writing-mode:vertical-rl;text-orientation:mixed;white-space:nowrap;line-height:.82;font-size:5.2pt;font-weight:900;transform:none;transform-origin:center center;}',
      '#'+ROOT_ID+' .om-duty-committee{position:absolute;right:.7mm;left:auto;top:50%;transform:translateY(-50%);}',
      '#'+ROOT_ID+' .om-duty-period-mark{position:absolute;right:.35mm;top:auto;bottom:.2mm;font-size:5.2pt;line-height:1;font-weight:900;color:#000!important;white-space:nowrap;}#'+ROOT_ID+' .om-duty-period-mark sub{font-size:4pt;line-height:1;vertical-align:sub;}',
      '#'+ROOT_ID+' .om-correction-cell{text-align:right!important;padding-right:.7mm!important;}#'+ROOT_ID+' .om-correction-label{color:#000!important;font-size:4.4pt!important;direction:rtl;}#'+ROOT_ID+' .om-floor-head-label{font-size:4.4pt;gap:.1mm;}#'+ROOT_ID+' .om-floor-head-label .om-vertical-label{font-size:3.8pt;font-weight:900;}',
      '#'+ROOT_ID+' .om-floor-monitor{display:inline-flex;align-items:center;justify-content:center;margin:0 auto;padding:.1mm 0;font-size:4.4pt;line-height:.9;font-weight:800;}#'+ROOT_ID+' .om-empty-cell{font-size:7pt;}',
      '#'+ROOT_ID+' .om-sheet-footer{display:flex;justify-content:space-between;gap:2mm;margin-top:auto;padding-top:1mm;border-top:.6pt solid #000;font-size:7.5pt;font-weight:700;}',
      '#'+ROOT_ID+' .os-page{direction:rtl;width:100%;min-height:0!important;height:auto!important;}',
      '#'+ROOT_ID+' .os-page,#'+ROOT_ID+' .os-page *{font-family:"Noto Sans Arabic","Noto Kufi Arabic",Tahoma,Arial,sans-serif!important;}',
      '#'+ROOT_ID+' .os-table{table-layout:fixed;width:100%;margin-bottom:3mm;}',
      '#'+ROOT_ID+' .os-table th{padding:1.5mm 1mm;font-size:11.5pt;}#'+ROOT_ID+' .os-table td{padding:0;font-size:11pt;}',
      '#'+ROOT_ID+' .os-table .sig-committee{width:17mm;font-weight:700;}#'+ROOT_ID+' .os-table .sig-grade{width:22mm;font-weight:700;}',
      '#'+ROOT_ID+' .os-table .sig-subject{width:34mm;font-weight:700;}#'+ROOT_ID+' .os-table .sig-invigilators{width:58mm;text-align:right;}',
      '#'+ROOT_ID+' .os-table .sig-signatures{width:42mm;}','#'+ROOT_ID+' .os-table tbody tr{height:17mm;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table tbody tr{height:auto!important;min-height:9.2mm;}',
      '#'+ROOT_ID+' .os-table td{font-size:11.5pt;}','#'+ROOT_ID+' .os-table th{background:#dce6ef!important;}',
      '#'+ROOT_ID+' .split-row{height:auto;min-height:8mm;line-height:1.25;padding:1mm 2mm;box-sizing:border-box;white-space:normal;overflow-wrap:anywhere;word-break:break-word;display:flex;align-items:center;text-align:right;}',
      '#'+ROOT_ID+' .sig-invigilators .split-row:first-child,#'+ROOT_ID+' .sig-signatures .split-row:first-child{border-bottom:1px solid #000;}',
      '#'+ROOT_ID+' .sig-invigilators .split-row:last-child,#'+ROOT_ID+' .sig-signatures .split-row:last-child{border-bottom:0;}',
      '#'+ROOT_ID+' .section-title{font-size:12pt;font-weight:700;margin:2.5mm 0 1mm;background:#ececec!important;border:1px solid #000;padding:1.2mm 2mm;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .os-approvals{border:1.5px solid #000;padding:2.65mm 4mm;margin-top:3.7mm;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3mm;text-align:center;font-size:11.5pt;font-weight:700;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .os-approvals div{display:flex;flex-direction:column;gap:1mm;min-width:0;}',
      '#'+ROOT_ID+' .os-approvals .approval-line{margin-top:7.4mm;white-space:nowrap;font-size:11.5pt;}',
      '#'+ROOT_ID+' .os-footer{display:flex;justify-content:space-between;margin-top:2mm;padding-top:1mm;border-top:.5pt solid #555;font-size:7.5pt;}',
      '#'+ROOT_ID+' .oh-page{direction:rtl;width:100%;min-height:190mm;break-after:page;page-break-after:always;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .oh-page:last-child{break-after:auto;page-break-after:auto;}',
      '#'+ROOT_ID+' .oh-hours-document{break-inside:auto!important;page-break-inside:auto!important;}',
      '#'+ROOT_ID+' .oh-hours-document .oh-table{break-inside:auto!important;page-break-inside:auto!important;}',
      '#'+ROOT_ID+' .oh-hours-document .oh-table thead{display:table-header-group;}',
      '#'+ROOT_ID+' .oh-hours-document .oh-table tbody{display:table-row-group;}',
      '#'+ROOT_ID+' .oh-report-legend{display:flex;flex-wrap:wrap;align-items:center;gap:1mm;margin:1mm 0 2mm;padding:1mm 1.5mm;border:1px solid #cbd5e1;border-radius:1mm;background:#f8fafc!important;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .oh-report-legend span{display:inline-block;padding:.45mm 1mm;border:.4pt solid #cbd5e1;border-radius:1mm;font-size:6.8pt;font-weight:800;white-space:nowrap;}',
      '#'+ROOT_ID+' .oh-report-legend .correction{background:#dcfce7!important;color:#14532d!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-report-legend .period-one{background:#eff6ff!important;color:#1e3a8a!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-report-legend .period-two{background:#ecfeff!important;color:#155e75!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-report-legend .grade12{background:#fef3c7!important;color:#92400e!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-report-legend .floor{background:#fce7f3!important;color:#9d174d!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-report-legend .reserve{background:#ffedd5!important;color:#9a3412!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-report-legend .period-two-code{background:#fde047!important;color:#713f12!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-page-meta{font-size:8pt;font-weight:700;text-align:center;margin:1mm 0 2mm;}',
      '#'+ROOT_ID+' .oh-table{table-layout:fixed;width:100%;}',
      '#'+ROOT_ID+' .oh-table th,#'+ROOT_ID+' .oh-table td{font-size:8pt;padding:.35mm .3mm;text-align:center;vertical-align:middle;border:.4pt solid #222;}#'+ROOT_ID+' .oh-table th{font-size:8.5pt;}',
      '#'+ROOT_ID+' .oh-table .oh-index-head,#'+ROOT_ID+' .oh-table .oh-index{width:8mm;font-weight:700;}',
      '#'+ROOT_ID+' .oh-table .oh-teacher-head,#'+ROOT_ID+' .oh-table .oh-teacher{width:44mm;text-align:right;font-size:9pt;overflow-wrap:anywhere;font-weight:700;}',
      '#'+ROOT_ID+' .oh-teacher-name{display:block;font-size:8pt;line-height:1.05;}#'+ROOT_ID+' .oh-specialty{display:block;margin-top:.2mm;font-size:6.5pt;font-weight:500;line-height:1.0;color:#333;}',
      '#'+ROOT_ID+' .oh-table .oh-days-head,#'+ROOT_ID+' .oh-table .oh-days{width:13mm;font-weight:700;}',
      '#'+ROOT_ID+' .oh-table .oh-core-head,#'+ROOT_ID+' .oh-table .oh-core-total{width:19mm;font-weight:700;background:#edf2f7!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-table .oh-grade12-head,#'+ROOT_ID+' .oh-table .oh-grade12-total{width:15mm;font-weight:700;background:#f7f0df!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-grade12-mark{display:inline-flex;align-items:center;justify-content:center;min-width:8mm;min-height:8mm;font-size:19pt;font-weight:900;line-height:1;border:1.2pt solid currentColor;border-radius:1.5mm;}#'+ROOT_ID+' .oh-grade12-mark.is-yes{color:#087443;}#'+ROOT_ID+' .oh-grade12-mark.is-no{color:#94A3B8;border-color:#CBD5E1;}',
      '#'+ROOT_ID+' .oh-duty-entry{display:block;line-height:1.02;margin:.35mm 0;padding:.4mm .6mm;border:.4pt solid #cbd5e1;border-right:1mm solid #1e4976;border-radius:.8mm;background:#f4f7fa!important;color:#0f2a44!important;break-inside:avoid;page-break-inside:avoid;}#'+ROOT_ID+' .oh-duty-entry.oh-period2-entry{background:#ebf7f9!important;border-color:#bae6fd;border-right-color:#0e7490;}#'+ROOT_ID+' .oh-duty-entry.oh-grade12-entry{background:#fef9ec!important;border-color:#f3d999;border-right-color:#d97706;color:#92400e!important;}#'+ROOT_ID+' .oh-duty-entry strong{display:block;font-size:7.5pt;border-bottom:.35pt dashed #64748b;padding-bottom:.15mm;}#'+ROOT_ID+' .oh-duty-entry small{display:block;font-size:7pt;padding-top:.15mm;}#'+ROOT_ID+' .oh-period-mark{display:inline-block;margin-right:1mm;padding:.15mm 1mm;font-size:7pt;font-weight:900;white-space:nowrap;background:#fde047!important;color:#713f12!important;border:.45pt solid #eab308;border-radius:.7mm;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-table .oh-total-head,#'+ROOT_ID+' .oh-table .oh-total{width:19mm;font-weight:800;background:#e2e8f0!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:2mm;margin:2mm 0 3mm;padding:2mm 3mm;background:#f8fafc;border-bottom:1px solid #e2e8f0;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .oh-kpi{display:flex;align-items:center;justify-content:space-between;gap:2mm;padding:1.5mm 2mm;background:#fff;border:1px solid #e2e8f0;border-right:1mm solid #0f2a44;border-radius:1mm;min-width:0;}',
      '#'+ROOT_ID+' .oh-kpi.teal{border-right-color:#0e7490;}#'+ROOT_ID+' .oh-kpi.gold{border-right-color:#d97706;}',
      '#'+ROOT_ID+' .oh-kpi small{font-size:7.2pt;color:#475569;font-weight:700;}#'+ROOT_ID+' .oh-kpi strong{font-size:9.5pt;color:#0f2a44;font-weight:800;white-space:nowrap;}',
      '#'+ROOT_ID+' .oh-total strong{display:block;font-size:8pt;}#'+ROOT_ID+' .oh-total-progress{display:block;height:1.1mm;margin-top:.8mm;border-radius:2mm;background:#e2e8f0;overflow:hidden;}#'+ROOT_ID+' .oh-total-progress i{display:block;height:100%;background:#0f2a44;border-radius:2mm;}#'+ROOT_ID+' .oh-total-progress.is-near i{background:#d97706;}#'+ROOT_ID+' .oh-total-progress.is-complete i{background:#059669;}',
      '#'+ROOT_ID+' .oh-total-progress-note{display:block;font-size:6pt;color:#92400e;}',
      '#'+ROOT_ID+' .oh-table td.oh-empty-day{background:#fff!important;color:#111!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-table td.oh-correction-day{background:#dcfce7!important;color:#166534!important;font-weight:800;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-correction-entry{display:block;margin-top:.35mm;font-size:6.6pt;font-weight:700;color:#166534!important;}',
      '#'+ROOT_ID+' .oh-table td.oh-floor-day{background:#fce7f3!important;color:#9d174d!important;font-weight:800;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-table td.oh-reserve-day{background:#ffedd5!important;color:#9a3412!important;font-weight:800;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-reserve-monitor{display:block;padding:.4mm;border-radius:1mm;background:#ffedd5!important;color:#9a3412!important;font-size:6.8pt;font-weight:800;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-table td.oh-duty-day.has-reserve:not(.has-correction):not(.has-floor-monitor){background:#ffedd5!important;color:#9a3412!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-mixed-duty-day .oh-reserve-monitor{margin-top:.4mm;border-right:1mm solid #ea580c;}',
      '#'+ROOT_ID+' .oh-floor-monitor{display:block;padding:.4mm;border-radius:1mm;background:#fce7f3!important;color:#9d174d!important;font-size:6.8pt;font-weight:800;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-mixed-duty-day{background:#fff!important;color:#0f2a44!important;}#'+ROOT_ID+' .oh-mixed-duty-day .oh-correction-entry{padding:.4mm;background:#dcfce7!important;border-right:1mm solid #059669;color:#166534!important;}#'+ROOT_ID+' .oh-mixed-duty-day .oh-floor-monitor{margin-top:.4mm;border-right:1mm solid #db2777;}',
      '#'+ROOT_ID+' .oh-table td.oh-duty-day.has-correction.has-floor-monitor{background:#dcfce7!important;background-color:#dcfce7!important;background-image:linear-gradient(#dcfce7,#dcfce7)!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}',
      '#'+ROOT_ID+' .oh-table td.oh-duty-day.has-correction{background:#dcfce7!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-table td.oh-duty-day.has-floor-monitor{background:#fce7f3!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-table .oh-day-head span,#'+ROOT_ID+' .oh-table .oh-day-head bdi{display:block;font-size:7.7pt;}',
      '#'+ROOT_ID+' .oh-table tbody tr{height:auto;break-inside:avoid;page-break-inside:avoid;}','#'+ROOT_ID+' .oh-table tbody td{line-height:1.05;}','#'+ROOT_ID+' .oh-table thead th{background:#dce6ef!important;}','#'+ROOT_ID+' .oh-table tbody tr:nth-child(even) td.oh-index,#'+ROOT_ID+' .oh-table tbody tr:nth-child(even) td.oh-teacher{background:#f0f3f6!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .oh-duty{display:block;line-height:1.12;margin:.3mm 0;}#'+ROOT_ID+' .oh-duty strong{display:block;font-size:9pt;border-bottom:.5pt dashed #555;padding-bottom:.4mm;}#'+ROOT_ID+' .oh-duty small{display:block;font-size:8.5pt;padding-top:.5mm;}',
      '#'+ROOT_ID+' .oh-floor-monitor{display:inline-block;font-size:6.2pt;line-height:1.1;font-weight:700;color:#334155;}#'+ROOT_ID+' .oh-footer{display:flex;flex-direction:column;gap:1mm;border-top:.5pt solid #555;margin-top:1.5mm;padding-top:1mm;font-size:7.2pt;}#'+ROOT_ID+' .oh-footer-legend,#'+ROOT_ID+' .oh-footer-signatures{display:flex;justify-content:space-between;align-items:center;gap:1.5mm;flex-wrap:wrap;}#'+ROOT_ID+' .oh-footer-legend span{display:inline-block;padding:.45mm 1mm;border:.4pt solid #CBD5E1;border-radius:1mm;font-size:6.7pt;font-weight:800;white-space:nowrap;}#'+ROOT_ID+' .oh-footer-legend .correction{background:#DCFCE7!important;color:#14532D!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}#'+ROOT_ID+' .oh-footer-legend .period-one{background:#EFF6FF!important;color:#1E3A8A!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}#'+ROOT_ID+' .oh-footer-legend .period-two{background:#ECFEFF!important;color:#155E75!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}#'+ROOT_ID+' .oh-footer-legend .grade12{background:#FEF3C7!important;color:#92400E!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}#'+ROOT_ID+' .oh-footer-legend .floor{background:#FCE7F3!important;color:#9D174D!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}#'+ROOT_ID+' .oh-footer-signatures span{flex:1 1 45%;font-size:7pt;font-weight:800;text-align:center;}',
      '#'+ROOT_ID+' .cr-page{direction:rtl;width:100%;break-after:page;page-break-after:always;}',
      '#'+ROOT_ID+' .cr-page,#'+ROOT_ID+' .cr-page *{font-family:"Traditional Arabic","Noto Naskh Arabic","Times New Roman",serif!important;}',
      '#'+ROOT_ID+' .cr-page:last-child{break-after:auto;page-break-after:auto;}',
      '#'+ROOT_ID+' .cr-header{display:flex;justify-content:space-between;align-items:stretch;gap:2mm;margin-bottom:2.5mm;direction:rtl;}',
      '#'+ROOT_ID+' .cr-header-right,#'+ROOT_ID+' .cr-header-left{width:27%;font-size:8.2pt;font-weight:700;line-height:1.45;white-space:normal;}',
      '#'+ROOT_ID+' .cr-header-center{flex:1;text-align:center;border:1px solid #8b9bab;background:#dce6ef!important;padding:1.5mm 2mm;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .cr-header-center h1{font-size:13pt;font-weight:800;margin:0 0 1mm;}#'+ROOT_ID+' .cr-header-center p{font-size:8.2pt;font-weight:700;margin:.5mm 0;}',
      '#'+ROOT_ID+' .cr-header-left{text-align:left;}',
      '#'+ROOT_ID+' .cr-section-title{margin:2mm 0 1.5mm;padding:1.5mm 2mm;border:1px solid #111;background:#e8edf2!important;font-size:10pt;font-weight:700;text-align:center;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .cr-table{width:100%;table-layout:fixed;border-collapse:collapse;}',
      '#'+ROOT_ID+' .cr-table th,#'+ROOT_ID+' .cr-table td{border:1px solid #111;padding:1mm .7mm;text-align:center;vertical-align:middle;overflow-wrap:anywhere;}',
      '#'+ROOT_ID+' .cr-table th{background:#dce6ef!important;font-size:8.3pt;font-weight:700;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .cr-table td{font-size:8pt;line-height:1.2;}',
      '#'+ROOT_ID+' .cr-table th:nth-child(1){width:14mm;}#'+ROOT_ID+' .cr-table th:nth-child(2){width:17mm;}#'+ROOT_ID+' .cr-table th:nth-child(3){width:34mm;}#'+ROOT_ID+' .cr-table th:nth-child(4){width:49mm;}#'+ROOT_ID+' .cr-table th:nth-child(5){width:49mm;}#'+ROOT_ID+' .cr-table th:nth-child(6){width:23mm;}',
      '#'+ROOT_ID+' .cr-table .cr-number,#'+ROOT_ID+' .cr-table .cr-grade{font-weight:700;}',
      '#'+ROOT_ID+' .cr-table .cr-subject{text-align:right;font-weight:700;padding-right:1.5mm;}',
      '#'+ROOT_ID+' .cr-table .cr-row{height:16mm;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .cr-split{height:7mm;line-height:7mm;padding:0 1.5mm;overflow-wrap:anywhere;}#'+ROOT_ID+' .cr-split:first-child{border-bottom:1px solid #111;}',
      '#'+ROOT_ID+' .cr-table tbody tr:nth-child(even) td{background:#f0f3f6!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .cr-approvals{display:flex;justify-content:space-between;gap:2mm;margin-top:4mm;padding:3mm 1mm;border:1px solid #111;font-size:8pt;font-weight:700;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .cr-footer{margin-top:2mm;padding-top:1mm;border-top:.5pt solid #555;text-align:center;font-size:7pt;}',
      '#'+ROOT_ID+' .summary-page{direction:rtl;width:100%;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .summary-page .official-header{padding:1.2mm 2mm;margin-bottom:1.2mm;gap:1mm;}',
      '#'+ROOT_ID+' .summary-page .official-header .header-right,#'+ROOT_ID+' .summary-page .official-header .header-left{font-size:8pt;line-height:1.2;}',
      '#'+ROOT_ID+' .summary-page .official-header h1{font-size:12pt;margin:0;}#'+ROOT_ID+' .summary-page .official-header p{font-size:8pt;margin:.3mm 0;}',
      '#'+ROOT_ID+' .summary-page .summary-table{border-collapse:collapse;border-spacing:0;direction:rtl;}',
      '#'+ROOT_ID+' .summary-page .summary-table th,#'+ROOT_ID+' .summary-page .summary-table td{padding:.65mm .55mm;font-size:8pt;line-height:1.05;}',
      '#'+ROOT_ID+' .summary-page .summary-table th{font-size:8.5pt;padding:1mm .5mm;}',
      '#'+ROOT_ID+' .summary-page .summary-date{width:20mm;direction:rtl;text-align:center;}',
      '#'+ROOT_ID+' .summary-page .summary-grade{width:19mm;}',
      '#'+ROOT_ID+' .summary-page .summary-period{width:24mm;}',
      '#'+ROOT_ID+' .summary-page .period-badge{font-size:7.5pt;padding:.15mm .6mm;white-space:nowrap;}',
      '#'+ROOT_ID+' .summary-page .summary-committees{width:29mm;}',
      '#'+ROOT_ID+' .summary-page .summary-committees small{font-size:6.5pt;}',
      '#'+ROOT_ID+' .summary-page .summary-time{width:23mm;white-space:nowrap;direction:ltr;}',
      '#'+ROOT_ID+' .summary-page .summary-time-range{direction:ltr;unicode-bidi:isolate;white-space:nowrap;}',
      '#'+ROOT_ID+' .summary-page .summary-day-group tr:first-child td{border-top:2pt solid #263746!important;}',
      '#'+ROOT_ID+' .summary-page .summary-day-group,#'+ROOT_ID+' .summary-page .summary-day-group tr{break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .summary-page .summary-table tbody tr{height:auto;}',
      '@media print{#'+ROOT_ID+' .summary-page{break-before:auto;page-break-before:auto;break-after:auto;page-break-after:auto;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .summary-page .summary-table{width:100%;}}',
      '#'+ROOT_ID+' .release-page{direction:rtl;width:100%;}',
      '#'+ROOT_ID+' .release-table th,#'+ROOT_ID+' .release-table td{font-size:11pt;padding:3mm 2mm;border:1px solid #000;}',
      '#'+ROOT_ID+' .release-table th{background:#e8edf2!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .release-table tbody tr{break-inside:avoid;page-break-inside:avoid;height:12mm;}',
      '#'+ROOT_ID+' .summary-range{text-align:center;font-size:9pt;font-weight:700;margin:1mm 0 2mm;}',
      '#'+ROOT_ID+' .summary-table{table-layout:fixed;width:100%;}',
      '#'+ROOT_ID+' .summary-table th,#'+ROOT_ID+' .summary-table td{border:1px solid #000;padding:1.5mm 1mm;font-size:10.5pt;vertical-align:middle;}',
      '#'+ROOT_ID+' .summary-table th{background:#dce6ef!important;font-size:11pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .summary-date{font-weight:700;background:#f9f9f9!important;width:25mm;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .summary-date strong,#'+ROOT_ID+' .summary-date bdi{display:block;}',
      '#'+ROOT_ID+' .summary-grade{font-weight:700;width:24mm;}#'+ROOT_ID+' .summary-grade small{display:block;font-size:7.5pt;font-weight:400;}',
      '#'+ROOT_ID+' .summary-period{width:29mm;}#'+ROOT_ID+' .period-badge{display:inline-block;border:1px solid #000;padding:.3mm 1mm;font-size:9.5pt;font-weight:700;background:#efefef!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .summary-period .period-first{background:#e4f4e8!important;border-color:#78ad86!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .summary-period .period-second{background:#fff3cc!important;border-color:#d6b75e!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .summary-table{border-collapse:collapse;border-spacing:0;}',
      '#'+ROOT_ID+' .summary-day-group tr:first-child td{border-top:2.5pt solid #263746!important;}',
      '#'+ROOT_ID+' .summary-day-group+.summary-day-group tr:first-child td{border-top:2.5pt solid #263746!important;}',
      '#'+ROOT_ID+' .summary-subject{text-align:right;font-weight:700;padding-right:2mm;}',
      '#'+ROOT_ID+' .summary-committees{width:34mm;font-weight:700;}#'+ROOT_ID+' .summary-committees small{display:block;font-size:7.5pt;}',
      '#'+ROOT_ID+' .summary-time{width:28mm;white-space:nowrap;}',
      '#'+ROOT_ID+' .summary-day-group,#'+ROOT_ID+' .summary-day-group tr{break-inside:avoid;page-break-inside:avoid;}','#'+ROOT_ID+' .summary-table tbody tr{height:13mm;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table{table-layout:fixed;width:100%;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-committee{width:13%!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-grade{width:9%!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-subject{width:20%!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-invigilators{width:36%!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-signatures{width:22%!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-committee-row td{height:12.8mm!important;padding-top:0!important;padding-bottom:0!important;}',

      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-committee-row{height:12.8mm;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .os-page .sig-signatures .split-row{height:6.2mm!important;min-height:6.2mm!important;padding:.2mm .8mm!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .split-row{height:6.2mm!important;min-height:6.2mm!important;padding:.2mm .8mm!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .split-row{font-size:14pt!important;font-weight:800;line-height:1.05!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-committee,#'+ROOT_ID+' .os-page .sig-signature-table .sig-grade{font-size:14pt!important;font-weight:900;}',
      '#'+ROOT_ID+' .os-page .sig-single-row{display:flex;align-items:center;justify-content:center;min-height:11.8mm!important;height:11.8mm!important;padding:.3mm .8mm!important;line-height:1.02!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .sig-single-row{font-size:14pt!important;font-weight:800;text-align:right;justify-content:flex-start;}',
      '#'+ROOT_ID+' .os-page .sig-signatures .sig-single-signature{border:0!important;}',
      '#'+ROOT_ID+' .os-page .os-approvals{display:none!important;}',
      '@media print{body.exam-official-print-mode>*:not(#'+ROOT_ID+'){display:none!important;}#'+ROOT_ID+'{display:block!important;}',
      '#'+ROOT_ID+' .op-table thead,#'+ROOT_ID+' .om-table thead,#'+ROOT_ID+' .os-table thead,#'+ROOT_ID+' .oh-table thead,#'+ROOT_ID+' .summary-table thead{display:table-header-group;}',
      '#'+ROOT_ID+' .op-table tr,#'+ROOT_ID+' .om-table tr,#'+ROOT_ID+' .os-table tr,#'+ROOT_ID+' .oh-table tr,#'+ROOT_ID+' .summary-table tr{break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .om-page,#'+ROOT_ID+' .os-page,#'+ROOT_ID+' .oh-page{break-after:page;page-break-after:always;margin:0!important;box-shadow:none!important;overflow:visible!important;}',
      '#'+ROOT_ID+' .om-page{height:188mm;min-height:188mm;max-height:188mm;box-sizing:border-box;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .om-page:last-child,#'+ROOT_ID+' .os-page:last-child,#'+ROOT_ID+' .oh-page:last-child{break-after:auto;page-break-after:auto;}}',
      '#'+ROOT_ID+' .om-page.om-reference-page,#'+ROOT_ID+' .om-page.om-reference-page *{font-family:"Noto Sans Arabic","Cairo","Segoe UI",Tahoma,Arial,sans-serif!important;}',
      '#'+ROOT_ID+' .om-reference-warning.no-print{margin:0 0 2mm;padding:1.5mm 2mm;border-right:1mm solid #DC2626;background:#FEF2F2!important;color:#7F1D1D!important;font-size:7.5pt;line-height:1.5;}',
      '#'+ROOT_ID+' .om-reference-warning.no-print ul{margin:1mm 0 1.5mm;padding-right:4mm;}',
      '#'+ROOT_ID+' .om-reference-warning-action{margin-top:1mm;padding:1.2mm 2.5mm;border:1px solid #991B1B;border-radius:5px;background:#7F1D1D!important;color:#FFFFFF!important;font:700 7.5pt "Noto Sans Arabic",Tahoma,sans-serif;cursor:pointer;}',
      '#'+ROOT_ID+' .om-page.om-reference-page{display:block!important;direction:rtl!important;width:287.95mm!important;height:auto!important;min-height:0!important;max-height:none!important;box-sizing:border-box!important;margin:0 auto!important;padding:0!important;overflow:hidden!important;page-break-after:always;break-after:page;}',
      '#'+ROOT_ID+' .om-page.om-reference-page:last-child{page-break-after:auto;break-after:auto;}',
      '#'+ROOT_ID+' .om-reference-header{display:table!important;width:100%!important;table-layout:fixed;border-bottom:1.5pt solid #1E3A5F;padding-bottom:2.2mm;margin-bottom:2.2mm;direction:rtl;}',
      '#'+ROOT_ID+' .om-reference-header>div{display:table-cell!important;vertical-align:middle;}',
      '#'+ROOT_ID+' .om-ref-header-right{width:25%;text-align:right;}',
      '#'+ROOT_ID+' .om-ref-ministry{font-size:9.5pt;font-weight:700;color:#1E3A5F!important;line-height:1.25;}',
      '#'+ROOT_ID+' .om-ref-school{font-size:8.2pt;font-weight:700;color:#0F172A!important;line-height:1.25;}',
      '#'+ROOT_ID+' .om-ref-header-center{width:50%;text-align:center;}',
      '#'+ROOT_ID+' .om-ref-header-center h1{margin:0;font-size:12pt!important;font-weight:800;color:#1E3A5F!important;line-height:1.2;text-align:center;}',
      '#'+ROOT_ID+' .om-ref-meta{font-size:7.6pt;color:#334155!important;margin-top:.8mm;line-height:1.2;font-weight:600;}',
      '#'+ROOT_ID+' .om-ref-header-left{width:25%;text-align:left;font-size:7.6pt;color:#334155!important;line-height:1.35;}',
      '#'+ROOT_ID+' .om-reference-legend{display:table!important;width:100%!important;table-layout:fixed;border-collapse:collapse;margin:0 0 2.4mm;border:.5pt solid #CBD5E1;direction:rtl;}',
      '#'+ROOT_ID+' .om-ref-legend-item{display:table-cell!important;width:25%;text-align:center;vertical-align:middle;padding:1.2mm 2mm;font-size:7.8pt;font-weight:700;border-left:.5pt solid #CBD5E1;}',
      '#'+ROOT_ID+' .om-ref-legend-item:last-child{border-left:0;}',
      '#'+ROOT_ID+' .om-ref-legend-correction{background:#DCFCE7!important;color:#14532D!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-ref-legend-special{background:#E0E7FF!important;color:#3730A3!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-ref-legend-floor{background:#FFF5F5!important;color:#991B1B!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-ref-legend-symbol{display:inline-block;margin-left:2mm;font-weight:800;}',
      '#'+ROOT_ID+' .om-matrix-table.om-reference-table{direction:rtl!important;width:287.95mm!important;max-width:287.95mm!important;height:auto!important;border-collapse:collapse!important;table-layout:fixed!important;border:.9pt solid #1E3A5F!important;font-size:7.5pt!important;margin:0!important;}',
      '#'+ROOT_ID+' .om-reference-table th,#'+ROOT_ID+' .om-reference-table td{box-sizing:border-box;border:.45pt solid #CBD5E1!important;padding:0!important;margin:0!important;text-align:center;vertical-align:middle;overflow:hidden;white-space:nowrap;writing-mode:horizontal-tb;line-height:1.1;}',
      '#'+ROOT_ID+' .om-reference-table .om-index-head{width:6mm!important;background:#1E3A5F!important;color:#FFFFFF!important;font-size:7.2pt!important;font-weight:700;border-color:#1E3A5F!important;border-bottom:.9pt solid #1E3A5F!important;}',
      '#'+ROOT_ID+' .om-reference-table .om-teacher-head,#'+ROOT_ID+' .om-reference-table .om-teacher{width:43mm;text-align:right!important;padding-right:2.2mm!important;padding-left:1mm!important;}',
      '#'+ROOT_ID+' .om-reference-table .om-teacher-head{background:#1E3A5F!important;color:#FFFFFF!important;font-size:8pt!important;font-weight:700;border-color:#1E3A5F!important;border-bottom:.9pt solid #1E3A5F!important;}',
      '#'+ROOT_ID+' .om-reference-table .om-day-head{height:7.2mm;background:#E2E8F0!important;color:#0F172A!important;border-top:.9pt solid #1E3A5F!important;border-bottom:.5pt solid #64748B!important;border-left:.95pt solid #475569!important;font-size:6.8pt!important;font-weight:800;}',
      '#'+ROOT_ID+' .om-reference-table .om-day-head.day-a{background:#E2E8F0!important;}#'+ROOT_ID+' .om-reference-table .om-day-head.day-b{background:#D8E3EF!important;}',
      '#'+ROOT_ID+' .om-ref-day-name{font-size:6.8pt;font-weight:800;color:#1E3A5F!important;line-height:1.1;}',
      '#'+ROOT_ID+' .om-ref-day-date{font-size:5.5pt;font-weight:600;color:#475569!important;direction:ltr;line-height:1.1;margin-top:.3mm;}',
      '#'+ROOT_ID+' .om-reference-table .om-stage-head{height:4.3mm;color:#0F172A!important;font-size:6.2pt!important;font-weight:700;border-bottom:.9pt solid #1E3A5F!important;}',
      '#'+ROOT_ID+' .om-reference-table .om-stage-head.day-a{background:#F1F5F9!important;}#'+ROOT_ID+' .om-reference-table .om-stage-head.day-b{background:#E6EEF6!important;}',
      '#'+ROOT_ID+' .om-reference-table .om-floor-head{background:#FEE2E2!important;color:#B91C1C!important;font-size:4.8pt!important;font-weight:800;border-bottom:.9pt solid #1E3A5F!important;border-left:.95pt solid #475569!important;}',
      '#'+ROOT_ID+' .om-reference-page-first .om-reference-table tbody tr{height:7.35mm!important;min-height:7.35mm!important;max-height:7.35mm!important;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .om-reference-page-cont .om-reference-table tbody tr{height:7.9mm!important;min-height:7.9mm!important;max-height:7.9mm!important;break-inside:avoid;page-break-inside:avoid;}',
      '#'+ROOT_ID+' .om-reference-table tbody td.om-index{width:6mm!important;font-size:6.4pt!important;font-weight:700;color:#475569!important;}',
      '#'+ROOT_ID+' .om-reference-table tbody td.om-teacher{width:43mm!important;text-align:right!important;padding-right:2.2mm!important;padding-left:1mm!important;font-size:7.4pt!important;font-weight:700;color:#0F172A!important;line-height:1.1;white-space:nowrap;}',
      '#'+ROOT_ID+' .om-reference-table tbody tr:nth-child(even) td.om-index,#'+ROOT_ID+' .om-reference-table tbody tr:nth-child(even) td.om-teacher{background:#F8FAFC!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-reference-table tbody td.om-empty-grade.day-a{background:#FFFFFF!important;}#'+ROOT_ID+' .om-reference-table tbody td.om-empty-grade.day-b{background:#F4F7FA!important;}',
      '#'+ROOT_ID+' .om-reference-table tbody tr td.om-ref-committee-cell,#'+ROOT_ID+' .om-reference-table tbody tr td.om-assigned-cell{background:#FEF3C7!important;color:#78350F!important;font-weight:800;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-reference-table tbody td.om-ref-correction-cell,#'+ROOT_ID+' .om-reference-table tbody td.om-correction-cell{background:#DCFCE7!important;color:#14532D!important;font-size:7.2pt!important;font-weight:800;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-reference-table tbody td.om-ref-special-cell,#'+ROOT_ID+' .om-reference-table tbody td.om-special-cell{background:#E0E7FF!important;color:#3730A3!important;font-size:7.2pt!important;font-weight:800;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-reference-table tbody td.om-ref-mixed-cell{background:#DCFCE7!important;color:#14532D!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-reference-table .om-ref-cell-item{display:block!important;font-weight:800;line-height:1.02;white-space:nowrap;}',
      '#'+ROOT_ID+' .om-reference-table .om-ref-item-committee{color:#14532D!important;}#'+ROOT_ID+' .om-reference-table .om-ref-item-correction{color:#14532D!important;}#'+ROOT_ID+' .om-reference-table .om-ref-item-special{color:#3730A3!important;}',
      '#'+ROOT_ID+' .om-reference-table .om-ref-committee-code{direction:ltr!important;unicode-bidi:isolate!important;white-space:nowrap;letter-spacing:-.15pt;}',
      '#'+ROOT_ID+' .om-reference-table tbody td.om-floor-cell{font-size:7.4pt!important;line-height:1!important;}',
      '#'+ROOT_ID+' .om-reference-table tbody td.om-monitor-cell,#'+ROOT_ID+' .om-reference-table tbody td.om-floor-active{background:#FFF1F2!important;color:#DC2626!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-reference-table .om-floor-indicator{display:inline-block!important;font-size:7.4pt!important;line-height:1!important;color:#DC2626!important;font-weight:900;}',
      '#'+ROOT_ID+' .om-matrix-table.om-reference-table tbody tr td.om-ref-correction-cell,#'+ROOT_ID+' .om-matrix-table.om-reference-table tbody tr td.om-correction-cell{background:#DCFCE7!important;color:#14532D!important;font-size:7.2pt!important;font-weight:800;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-reference-table thead tr th.om-floor-head{background:#CFFAFE!important;color:#155E75!important;border-color:#67E8F9!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-reference-table tbody tr td.om-floor-cell.om-empty-grade,#'+ROOT_ID+' .om-reference-table tbody tr td.om-floor-cell.om-monitor-cell{background:#CFFAFE!important;color:#155E75!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-reference-table tbody tr td.om-floor-cell.om-monitor-cell .om-floor-indicator{color:#155E75!important;}',
      '#'+ROOT_ID+' .om-reference-table td.om-reserve-cell{background:#FEF3C7!important;color:#92400E!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-reserve-indicator{display:inline-block;font-size:7pt;line-height:.9;font-weight:900;color:#92400E!important;}',
      '#'+ROOT_ID+' .om-combined-support .om-floor-indicator,#'+ROOT_ID+' .om-combined-support .om-reserve-indicator{display:block!important;line-height:.85!important;}',
      '#'+ROOT_ID+' .om-reserve-appendix-table{width:100%!important;table-layout:auto!important;}#'+ROOT_ID+' .om-reserve-appendix-table th,#'+ROOT_ID+' .om-reserve-appendix-table td{padding:1mm!important;text-align:center!important;}',
      '#'+ROOT_ID+' .cr-reserve-table th,#'+ROOT_ID+' .cr-floor-table th{width:50%!important;}',
      '@media print{#'+ROOT_ID+' .no-print{display:none!important;}#'+ROOT_ID+' .om-page.om-reference-page{height:auto!important;min-height:0!important;max-height:none!important;width:287.95mm!important;margin:0!important;padding:0!important;overflow:hidden!important;}}',
      // Daily signature sheet: consistent Times New Roman typography and full-height,
      // evenly distributed rows. Later rules intentionally override legacy print sizing.
      '#'+ROOT_ID+' .os-page{height:281.5mm!important;min-height:281.5mm!important;max-height:281.5mm!important;box-sizing:border-box!important;display:flex!important;flex-direction:column!important;overflow:visible!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table{width:100%!important;table-layout:fixed!important;flex:0 0 auto!important;margin-bottom:1mm!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-committee-row,#'+ROOT_ID+' .os-page .sig-signature-table .special-signature-row{height:var(--sig-row-height)!important;min-height:var(--sig-row-height)!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-committee-row>td,#'+ROOT_ID+' .os-page .sig-signature-table .special-signature-row>td{height:var(--sig-row-height)!important;padding-top:0!important;padding-bottom:0!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .split-row{font-family:"Times New Roman",serif!important;font-size:14pt!important;font-weight:400!important;line-height:1.12!important;height:calc(var(--sig-row-height) / 2)!important;min-height:calc(var(--sig-row-height) / 2)!important;max-height:calc(var(--sig-row-height) / 2)!important;padding:.5mm 1mm!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:normal!important;display:flex!important;align-items:center!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .split-row{justify-content:flex-start!important;text-align:right!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .sig-single-row{font-family:"Times New Roman",serif!important;font-size:14pt!important;font-weight:400!important;line-height:1.12!important;height:var(--sig-row-height)!important;min-height:var(--sig-row-height)!important;max-height:var(--sig-row-height)!important;padding:.5mm 1mm!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:normal!important;justify-content:flex-start!important;text-align:right!important;}',
      '#'+ROOT_ID+' .os-page .sig-signatures .split-row{height:calc(var(--sig-row-height) / 2)!important;min-height:calc(var(--sig-row-height) / 2)!important;max-height:calc(var(--sig-row-height) / 2)!important;padding:.5mm 1mm!important;}',
      '#'+ROOT_ID+' .os-page .sig-signatures .sig-single-signature{height:var(--sig-row-height)!important;min-height:var(--sig-row-height)!important;max-height:var(--sig-row-height)!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-committee{font-family:"Times New Roman",serif!important;font-size:14pt!important;font-weight:400!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .split-row,#'+ROOT_ID+' .os-page .sig-invigilators .sig-single-row{font-size:14pt!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-section{width:100%!important;margin-top:2mm!important;display:flex!important;flex:1 1 auto!important;flex-direction:column!important;min-height:0!important;break-inside:avoid!important;page-break-inside:avoid!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-title{text-align:center!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table{width:100%!important;table-layout:fixed!important;margin-top:1mm!important;flex:1 1 auto!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table .floor-index{width:8%!important;padding-left:.4mm!important;padding-right:.4mm!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table .floor-name{width:68%!important;text-align:right!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:12.2pt!important;font-weight:600!important;line-height:1.15!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:normal!important;padding:.5mm 1mm!important;box-sizing:border-box!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table .floor-signature{width:24%!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table tr.floor-duty-row{height:var(--sig-duty-row-height,8.9mm)!important;min-height:var(--sig-duty-row-height,8.9mm)!important;break-inside:avoid!important;page-break-inside:avoid!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table tr.floor-duty-row>td{height:var(--sig-duty-row-height,8.9mm)!important;}',
      // The daily signature sheet is a data-driven A4 portrait document; its layout is isolated from every other print report.
      '#'+ROOT_ID+' .os-page{width:190mm!important;height:279mm!important;min-height:279mm!important;max-height:279mm!important;box-sizing:border-box!important;display:flex!important;flex-direction:column!important;overflow:hidden!important;position:relative!important;direction:rtl!important;background:#fff!important;color:#0F172A!important;break-inside:avoid!important;page-break-inside:avoid!important;}',
      '#'+ROOT_ID+' .os-page:last-child{break-after:auto!important;page-break-after:auto!important;}',
      '#'+ROOT_ID+' .os-page .official-header{width:100%!important;height:31mm!important;min-height:31mm!important;max-height:31mm!important;flex:0 0 31mm!important;display:flex!important;flex-direction:row!important;align-items:center!important;justify-content:space-between!important;direction:rtl!important;gap:0!important;padding:0 0 1mm!important;margin:0!important;border:0!important;background:#fff!important;position:relative!important;box-sizing:border-box!important;}',
      '#'+ROOT_ID+' .os-page .header-right{width:34%!important;flex:0 0 34%!important;display:flex!important;flex-direction:column!important;align-items:stretch!important;justify-content:center!important;text-align:right!important;direction:rtl!important;white-space:nowrap!important;padding-left:1mm!important;font:600 10.2pt/1.3 "Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;color:#1B365D!important;}',
      '#'+ROOT_ID+' .os-page .header-right .sig-header-line{display:block!important;width:100%!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-weight:600!important;color:#1B365D!important;white-space:nowrap!important;}',
      '#'+ROOT_ID+' .os-page .header-right .sig-school-name{display:block!important;width:100%!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:9.2pt!important;font-weight:600!important;line-height:1.25!important;color:#0F172A!important;white-space:nowrap!important;}',
      '#'+ROOT_ID+' .os-page .header-center{width:37%!important;flex:0 0 37%!important;min-width:0!important;display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:center!important;gap:1.6mm!important;text-align:center!important;padding:0 1mm!important;border:0!important;background:#fff!important;}',
      '#'+ROOT_ID+' .os-page .header-center h1{margin:0!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:15.5pt!important;line-height:1.25!important;font-weight:700!important;color:#1B365D!important;text-align:center!important;text-decoration:none!important;white-space:nowrap!important;}',
      '#'+ROOT_ID+' .os-page .header-left{width:29%!important;flex:0 0 29%!important;display:flex!important;flex-direction:column!important;align-items:flex-start!important;justify-content:center!important;text-align:right!important;direction:rtl!important;padding-right:.4mm!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:9.3pt!important;line-height:1.55!important;font-weight:600!important;color:#0F172A!important;white-space:nowrap!important;}',
      '#'+ROOT_ID+' .os-page .sig-term-line{font-family:"Noto Sans Arabic",sans-serif!important;font-size:9.3pt!important;font-weight:600!important;color:#0F172A!important;white-space:nowrap!important;}',
      '#'+ROOT_ID+' .os-page .sig-period-heading{display:inline-block!important;align-self:center!important;margin:0!important;padding:1mm 8mm 1.1mm!important;border:1px solid #A9863C!important;border-radius:4px!important;background:#F6F1E6!important;color:#6B5014!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:11pt!important;line-height:1.25!important;font-weight:700!important;text-align:center!important;white-space:nowrap!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}',
      '#'+ROOT_ID+' .os-page .sig-date-line{margin-top:1mm!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:9.3pt!important;font-weight:600!important;color:#0F172A!important;white-space:nowrap!important;}',
      '#'+ROOT_ID+' .os-page .sig-date-separator{padding:0 .5mm!important;color:#64748B!important;}',
      '#'+ROOT_ID+' .os-page .sig-date-value,#'+ROOT_ID+' .os-page .sig-school-range{display:inline-block!important;direction:ltr!important;unicode-bidi:isolate!important;white-space:nowrap!important;font-family:"Noto Sans Arabic",sans-serif!important;}',
      '#'+ROOT_ID+' .os-page .sig-double-rule{position:absolute!important;bottom:0!important;left:0!important;right:0!important;height:3.2px!important;width:100%!important;display:flex!important;flex-direction:column!important;gap:.35px!important;}',
      '#'+ROOT_ID+' .os-page .sig-double-rule span:first-child{height:2.2px!important;background:#1B365D!important;width:100%!important;}',
      '#'+ROOT_ID+' .os-page .sig-double-rule span:last-child{height:1px!important;background:#A9863C!important;width:100%!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table{width:100%!important;table-layout:fixed!important;flex:0 0 auto!important;border-collapse:collapse!important;border:1.5px solid #1B365D!important;direction:rtl!important;margin:1mm 0 0!important;color:#0F172A!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table thead{display:table-header-group!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table th{height:8mm!important;padding:1mm .7mm!important;border:1px solid #CBD5E1!important;background:#1B365D!important;color:#FFFFFF!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:11.2pt!important;font-weight:700!important;line-height:1.2!important;text-align:center!important;white-space:nowrap!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table td{padding:.35mm .8mm!important;border:1px solid #CBD5E1!important;color:#0F172A!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:11.8pt!important;text-align:center!important;vertical-align:middle!important;white-space:normal!important;overflow:visible!important;overflow-wrap:anywhere!important;box-sizing:border-box!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table tbody tr{height:auto!important;min-height:0!important;max-height:none!important;break-inside:avoid!important;page-break-inside:avoid!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-committee{width:15%!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:11.2pt!important;font-weight:700!important;color:#1B365D!important;white-space:nowrap!important;padding:0 1mm!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-grade{width:9%!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:12pt!important;font-weight:700!important;color:#1B365D!important;white-space:nowrap!important;direction:rtl!important;padding:0 .5mm!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-subject{width:16%!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:11.8pt!important;font-weight:600!important;line-height:1.2!important;padding:1mm!important;text-align:center!important;white-space:pre-line!important;overflow-wrap:anywhere!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-invigilators{width:34%!important;padding:0!important;text-align:right!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-signatures{width:26%!important;padding:0!important;background-clip:padding-box!important;}',
      '#'+ROOT_ID+' .os-page .sig-row-even td{background:#F4F6FA!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}',
      '#'+ROOT_ID+' .os-page .sig-row-odd td{background:#FFFFFF!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}',
      '#'+ROOT_ID+' .os-page .sig-signature-table .sig-committee-row>td,#'+ROOT_ID+' .os-page .sig-signature-table .special-signature-row>td{height:auto!important;min-height:0!important;max-height:none!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .split-row,#'+ROOT_ID+' .os-page .sig-signatures .split-row{display:flex!important;align-items:center!important;justify-content:flex-start!important;min-height:calc(var(--sig-row-height,17.8mm)/2)!important;height:auto!important;max-height:none!important;padding:.5mm 1mm!important;line-height:1.15!important;white-space:normal!important;overflow:visible!important;overflow-wrap:anywhere!important;word-break:normal!important;text-align:right!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:12.2pt!important;font-weight:600!important;color:#0F172A!important;box-sizing:border-box!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .split-row:first-child,#'+ROOT_ID+' .os-page .sig-signatures .split-row:first-child{border-bottom:1.3px solid #94A3B8!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .split-row:last-child,#'+ROOT_ID+' .os-page .sig-signatures .split-row:last-child{border-top:0!important;}',
      '#'+ROOT_ID+' .os-page .sig-invigilators .sig-single-row,#'+ROOT_ID+' .os-page .sig-signatures .sig-single-row{display:flex!important;align-items:center!important;justify-content:flex-start!important;min-height:var(--sig-row-height,14.3mm)!important;height:auto!important;max-height:none!important;padding:.7mm 2mm!important;line-height:1.15!important;white-space:normal!important;overflow:visible!important;overflow-wrap:anywhere!important;text-align:right!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:12.2pt!important;font-weight:600!important;color:#0F172A!important;box-sizing:border-box!important;}',
      '#'+ROOT_ID+' .os-page .sig-signatures .sig-single-signature{border:0!important;background:transparent!important;}',
      '#'+ROOT_ID+' .os-page .sig-grade-pair{display:inline-block!important;direction:ltr!important;unicode-bidi:bidi-override!important;white-space:nowrap!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:12pt!important;font-weight:700!important;color:#1B365D!important;}',
      '#'+ROOT_ID+' .os-page .sig-grade-pair span{direction:ltr!important;unicode-bidi:bidi-override!important;}',
      '#'+ROOT_ID+' .os-page .sig-special-label{font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:10.4pt!important;font-weight:700!important;color:#6B5014!important;background:#F6F1E6!important;text-align:center!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-section{width:100%!important;flex:0 0 auto!important;display:flex!important;flex-direction:column!important;min-height:0!important;margin:2.65mm 0 0!important;break-inside:avoid!important;page-break-inside:avoid!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-title{height:7mm!important;min-height:7mm!important;max-height:7mm!important;display:flex!important;align-items:center!important;justify-content:center!important;margin:0!important;padding:1mm 3.7mm!important;border:0!important;background:#2B4C7E!important;color:#FFFFFF!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:11pt!important;font-weight:700!important;line-height:1.15!important;text-align:center!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table{display:table!important;width:100%!important;table-layout:fixed!important;border-collapse:collapse!important;border:1.5px solid #1B365D!important;margin:0!important;direction:rtl!important;break-inside:avoid!important;page-break-inside:avoid!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table thead{display:table-header-group!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table th{height:7.2mm!important;padding:1px 3px!important;border:1px solid #CBD5E1!important;background:#E8EEF5!important;color:#1B365D!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:10.6pt!important;font-weight:700!important;text-align:center!important;line-height:1.15!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table td{height:auto!important;padding:0!important;border:1px solid #CBD5E1!important;vertical-align:middle!important;overflow:visible!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table tr{height:auto!important;min-height:0!important;break-inside:avoid!important;page-break-inside:avoid!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table .floor-index{width:8%!important;text-align:center!important;font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;font-size:11.2pt!important;font-weight:600!important;color:#1B365D!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table .floor-name{width:68%!important;padding:.5mm 1mm!important;text-align:right!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:12.2pt!important;font-weight:600!important;line-height:1.15!important;color:#0F172A!important;white-space:normal!important;overflow-wrap:anywhere!important;box-sizing:border-box!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table .floor-signature{width:24%!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table tr.floor-duty-row{height:var(--sig-duty-row-height,8.9mm)!important;min-height:var(--sig-duty-row-height,8.9mm)!important;}',
      '#'+ROOT_ID+' .os-page .floor-duty-table tr.floor-duty-row>td{height:var(--sig-duty-row-height,8.9mm)!important;}',
      '#'+ROOT_ID+' .os-page .os-approvals{display:none!important;}#'+ROOT_ID+' .os-page .sig-daily-stats{display:none!important;}',
      '@media print{#'+ROOT_ID+' .os-page{width:190mm!important;height:279mm!important;min-height:279mm!important;max-height:279mm!important;margin:0!important;padding:0!important;box-shadow:none!important;overflow:hidden!important;break-after:page!important;page-break-after:always!important;}#'+ROOT_ID+' .os-page:last-child{break-after:auto!important;page-break-after:auto!important;}}',
      '#'+ROOT_ID+' .oh-table td.oh-correction-day,#'+ROOT_ID+' .oh-table td.oh-duty-day.has-correction,#'+ROOT_ID+' .oh-table td.oh-mixed-duty-day.has-correction{background:#dcfce7!important;background-color:#dcfce7!important;background-image:linear-gradient(#dcfce7,#dcfce7)!important;box-shadow:inset 0 0 0 9999px #dcfce7!important;border:1px solid #16a34a!important;border-right:1.2mm solid #16a34a!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}',
      '#'+ROOT_ID+' .oh-table td.oh-correction-day .oh-correction-label,#'+ROOT_ID+' .oh-table td.oh-correction-day .oh-correction-entry,#'+ROOT_ID+' .oh-table td.oh-duty-day.has-correction .oh-correction-entry,#'+ROOT_ID+' .oh-table td.oh-mixed-duty-day.has-correction .oh-correction-label,#'+ROOT_ID+' .oh-table td.oh-mixed-duty-day.has-correction .oh-correction-entry{display:block!important;background:#bbf7d0!important;background-color:#bbf7d0!important;color:#14532d!important;border:1px solid #16a34a!important;padding:.4mm .6mm!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}',
    ].join('');
  }
  function renderRoot(html,kind) {
    document.getElementById(ROOT_ID)?.remove();
    var node = document.createElement('main');
    node.id = ROOT_ID; node.className = 'official-print-root'; node.dir = 'rtl'; node.innerHTML = html;
    document.body.appendChild(node); document.body.classList.add('exam-official-print-mode');
    var style = document.getElementById(STYLE_ID);
    if (!style) { style = document.createElement('style'); style.id = STYLE_ID; document.head.appendChild(style); }
    var landscape = paperIsLandscape(kind);
    var pageMargin = pageMarginFor(kind);
    style.textContent = '@media print{@page{size:A4 '+(landscape?'landscape':'portrait')+';margin:'+
      pageMargin+';}}'+printCss();
  }
  function cloudIsSynced() {
    return !examCloudPendingPayload && !examCloudSaving && !examCloudConflict && !examCloudLastError;
  }
  function checkMatrixGate(records) {
    var assignments = assignmentMap(), unresolved = [];
    var source = Array.isArray(records) ? records : activeRecords();
    var stageDates = [];
    ['grade9','grade10','grade11','grade12'].forEach(function(stage) {
      uniqueDates(source.filter(function(item){return item && item.stageId === stage;})).forEach(function(date) {
        if (hasTwoExplicitStagePeriods(date,stage,source)) stageDates.push({date:date,stage:stage});
      });
    });
    stageDates.forEach(function(item) {
      var date = item.date, stage = item.stage;
      source.forEach(function(record) {
        if (!record || record.date !== date || record.stageId !== stage) return;
        var saved = assignments.get(record.uid);
        if (!saved) return;
        var hasAssignedTeacher = ['inv1','inv2'].some(function(slot) {
          return !!(saved[slot] || saved[slot + 'Id'] || saved[slot + 'Name']);
        });
        if (!hasAssignedTeacher) return;
        var periodRecord = Object.assign({},record,{
          periodId:val(record.periodId || saved.periodId || saved.periodNumber || saved.period)
        });
        var number = periodNumber(Object.assign({},periodRecord,{periodId:getExamPeriodId(periodRecord)}));
        if (number !== 1 && number !== 2) {
          unresolved.push((record.date || '') + ' — الصف ' + stage + ' — لجنة ' + val(record.committeeNum));
        }
      });
    });
    if (unresolved.length) {
      notify('تعذر طباعة كشف التوزيع بدقة: توجد تكليفات في صف له فترتان دون ربطها بالفترة الأولى أو الثانية في التقسيمة المحفوظة. أكمل ربط الفترة في إدارة جدول الاختبارات. أمثلة: ' +
        unresolved.slice(0,5).join('؛ '));
      return false;
    }
    return true;
  }

  function printCenterDateContextMatches(context) {
    if (!context || root.ExamDistributionWorkspace?.activeMode) return false;
    return context.revision === Number(examCloudRevision || 0) &&
      context.distributionVersion === Number(state.distributionVersion || 0) &&
      context.distributionDirty === (state.distributionDirty === true) &&
      context.schedule === state.examSchedule &&
      context.assignments === state.assignments &&
      context.specialCommittee === state.specialCommittee &&
      context.teachers === state.teachers &&
      context.floorAssignments === state.floorMonitorAssignments &&
      context.reserveAssignmentsRef === state.reserveTeacherAssignments &&
      context.floorLabels === state.floorMonitorSubjectLabels &&
      context.releaseDecisions === state.gradingReleaseDecisions &&
      context.releaseSchedule === state.gradingReleaseSchedule &&
      context.releaseMap === state.releaseMap &&
      context.examStages === state.examStages;
  }
  function getPrintCenterDateContext() {
    if (printCenterDateContextMatches(printCenterDateContext)) {
      var diagnostics = root.__examPrintCenterDiagnostics = root.__examPrintCenterDiagnostics || {};
      diagnostics.dateContextCacheHits = Number(diagnostics.dateContextCacheHits || 0) + 1;
      return printCenterDateContext;
    }
    var startedAt = Date.now();
    var hadActiveWorkspace = !!root.ExamDistributionWorkspace?.activeMode;
    var context = withPrintDataSnapshot(function () {
      var records = activeRecords();
      var special = specialCommitteeRecords();
      var correctionDates = approvedCorrectionReleaseRowsForPrint(records)
        .map(function (row) {
          return dateKey(row.releaseDate || row.savedReleaseDate || row.date);
        });
      var dates = Array.from(new Set(uniqueDates(records).concat(
        special.map(function (record) { return dateKey(record.date); }),
        correctionDates
      ).filter(Boolean))).sort();
      var dayByDate = new Map();
      var recordsByDate = new Map();
      var specialByDate = new Map();
      var scheduleByDate = new Map();
      records.forEach(function (record) {
        if (!dayByDate.has(record.date)) dayByDate.set(record.date, record.day);
        if (!recordsByDate.has(record.date)) recordsByDate.set(record.date,[]);
        recordsByDate.get(record.date).push(record);
      });
      special.forEach(function (record) {
        var key = dateKey(record.date);
        if (!dayByDate.has(key)) dayByDate.set(key, record.day);
        if (!specialByDate.has(key)) specialByDate.set(key,[]);
        specialByDate.get(key).push(record);
      });
      (Array.isArray(state.examSchedule) ? state.examSchedule : []).forEach(function (record) {
        var key = dateKey(record && record.date);
        if (!key) return;
        if (!scheduleByDate.has(key)) scheduleByDate.set(key,[]);
        scheduleByDate.get(key).push(record);
      });
      return {
        records:records,
        special:special,
        recordsByDate:recordsByDate,
        specialByDate:specialByDate,
        scheduleByDate:scheduleByDate,
        dates:dates,
        whatsappDates:whatsappDailyDatesFromSnapshot(),
        dayByDate:dayByDate,
        reserveAssignments:Array.isArray(state.reserveTeacherAssignments)
          ? state.reserveTeacherAssignments.map(function (item) { return Object.assign({},item); })
          : [],
        revision:Number(examCloudRevision || 0),
        distributionVersion:Number(state.distributionVersion || 0),
        distributionDirty:state.distributionDirty === true,
        schedule:state.examSchedule,
        assignments:state.assignments,
        specialCommittee:state.specialCommittee,
        teachers:state.teachers,
        floorAssignments:state.floorMonitorAssignments,
        reserveAssignmentsRef:state.reserveTeacherAssignments,
        floorLabels:state.floorMonitorSubjectLabels,
        releaseDecisions:state.gradingReleaseDecisions,
        releaseSchedule:state.gradingReleaseSchedule,
        releaseMap:state.releaseMap,
        examStages:state.examStages
      };
    });
    var diagnostics = root.__examPrintCenterDiagnostics = root.__examPrintCenterDiagnostics || {};
    diagnostics.dateContextBuilds = Number(diagnostics.dateContextBuilds || 0) + 1;
    diagnostics.lastDateContextBuildMs = Date.now() - startedAt;
    if (!hadActiveWorkspace) printCenterDateContext = context;
    return context;
  }
  function availableOfficialPrintDates() {
    return getPrintCenterDateContext().dates.slice();
  }

  function printDatesFromControls(availableDates) {
    var available = Array.isArray(availableDates)
      ? availableDates : getPrintCenterDateContext().dates;
    var mode = document.getElementById('official-print-date-mode');
    var selectedMode = mode ? mode.value : 'all';
    if (selectedMode === 'single') {
      var single = document.getElementById('official-print-date-single');
      return single && available.includes(single.value) ? [single.value] : [];
    }
    if (selectedMode === 'range') {
      var from = document.getElementById('official-print-date-from');
      var to = document.getElementById('official-print-date-to');
      var start = from && from.value, end = to && to.value;
      if (!start || !end || start > end) return [];
      return available.filter(function (date) { return date >= start && date <= end; });
    }
    return available;
  }
  function printDateRangeLabel(dates) {
    if (!dates || !dates.length) return '';
    if (dates.length === 1) return dayName(dates[0]) + ' ' + displayDate(dates[0]);
    return displayDate(dates[0]) + ' — ' + displayDate(dates[dates.length-1]);
  }
  function updateDateFilterControls(context) {
    var mode = document.getElementById('official-print-date-mode');
    var selected = mode ? mode.value : 'all';
    var singleWrap = document.getElementById('official-print-date-single-wrap');
    var rangeWrap = document.getElementById('official-print-date-range-wrap');
    if (singleWrap) singleWrap.classList.toggle('hidden',selected !== 'single');
    if (rangeWrap) rangeWrap.classList.toggle('hidden',selected !== 'range');
    var dates = printDatesFromControls(context && context.dates);
    var status = document.getElementById('official-print-date-status');
    if (status) status.textContent = dates.length
      ? (selected === 'single'
        ? 'سيُعرض هذا اليوم في جميع المستندات الرسمية: ' + printDateRangeLabel(dates)
        : 'سيُطبّق هذا النطاق على المستندات الرسمية: ' + printDateRangeLabel(dates))
      : 'اختر يوماً من الأيام المتاحة أو نطاقاً يحتوي أيام اختبارات أو تفريغ معتمدة.';
  }
  function renderOfficialPrintSingleDates(preferredDate, context) {
    var valueInput = document.getElementById('official-print-date-single');
    var section = document.getElementById('official-print-center-controls');
    if (!valueInput) return;
    context = context || getPrintCenterDateContext();
    // Single-day printing reuses the actual WhatsApp day choice. The selected
    // print date remains separate, but follows that button only while single
    // mode is active. No WhatsApp message or sharing logic is changed.
    var available = context.dates;
    var choices = context.whatsappDates.filter(function (date) {
      return available.includes(date);
    });
    if (!choices.length) choices = available.slice();
    var selected = val(preferredDate ||
      (section && section.dataset.whatsappSelectedDate) ||
      (section && section.dataset.officialPrintSelectedDate) || valueInput.value);
    if (!choices.includes(selected)) selected = choices[0] || '';
    valueInput.value = selected;
    if (section) section.dataset.officialPrintSelectedDate = selected;
  }
  function whatsappDailyDatesFromSnapshot() {
    // Derive the daily-message window from the active official schedule. Keep
    // every school workday between the first and last exam, including dates
    // without a persisted committee assignment. Older data without a schedule
    // falls back to the available official roster records.
    var scheduledDates = uniqueDates(Array.isArray(state.examSchedule) ? state.examSchedule : []);
    if (!scheduledDates.length) {
      scheduledDates = uniqueDates(activeRecords().concat(specialCommitteeRecords()));
    }
    // WhatsApp day choices are limited to actual exam dates; correction-only
    // and floor-only dates do not create a standalone exam roster message.
    scheduledDates = Array.from(new Set(scheduledDates.filter(Boolean))).sort();
    return calendarDateSpan(scheduledDates);
  }
  function whatsappDailyDates() {
    return getPrintCenterDateContext().whatsappDates.slice();
  }

  function whatsappClockMinutes(record) {
    var parsed = timeMinutes(record && record.start);
    if (parsed !== null) return parsed;
    var raw = Number(record && record.startMin);
    return Number.isFinite(raw) && raw >= 0 && raw < 1440 ? Math.round(raw) : null;
  }

  function whatsappClockLabel(minutes) {
    if (!Number.isFinite(minutes)) return '';
    var hour = Math.floor(minutes / 60), minute = minutes % 60;
    return String(hour) + ':' + String(minute).padStart(2,'0');
  }

  // WhatsApp daily rosters are official school outputs just like PDF reports.
  // Read the approved snapshot while an edit/new workspace is active so unsaved
  // floor-monitor changes never leak into messages sent to staff.
  function whatsappDailyModel(date, sharedContext) {
    var context = sharedContext || getPrintCenterDateContext();
    var selectedDate = dateKey(date);
    // Preserve the exported all-days API for diagnostics and existing callers,
    // while building and caching each day independently. Normal UI rendering
    // always passes the selected date and therefore never builds unused days.
    if (!selectedDate) {
      return context.whatsappDates.reduce(function (all, day) {
        return all.concat(whatsappDailyModel(day,context));
      },[]);
    }
    var buildStartedAt = Date.now();
    var modelsByDate = context.whatsappModelsByDate instanceof Map
      ? context.whatsappModelsByDate
      : (context.whatsappModelsByDate = new Map());
    if (modelsByDate.has(selectedDate)) {
      var diagnostics = root.__examPrintCenterDiagnostics = root.__examPrintCenterDiagnostics || {};
      diagnostics.whatsappModelCacheHits = Number(diagnostics.whatsappModelCacheHits || 0) + 1;
      diagnostics.lastWhatsAppModelCacheHitMs = Date.now() - buildStartedAt;
      return modelsByDate.get(selectedDate);
    }
    var build = function () {
      return whatsappDailyModelFromSnapshot(context.reserveAssignments,context,[selectedDate]);
    };
    var model = root.ExamDistributionWorkspace?.activeMode
      ? withPrintDataSnapshot(build) : build();
    modelsByDate.set(selectedDate,model);
    var diagnostics = root.__examPrintCenterDiagnostics = root.__examPrintCenterDiagnostics || {};
    diagnostics.whatsappModelBuilds = Number(diagnostics.whatsappModelBuilds || 0) + 1;
    diagnostics.lastWhatsAppModelBuildMs = Date.now() - buildStartedAt;
    return model;
  }

  function whatsappDailyModelFromSnapshot(reserveAssignmentsOverride, context, dateFilter) {
    context = context || null;
    var reportDates = context && Array.isArray(context.whatsappDates)
      ? context.whatsappDates : whatsappDailyDatesFromSnapshot();
    if (Array.isArray(dateFilter) && dateFilter.length) {
      var selectedDates = new Set(dateFilter.map(dateKey).filter(Boolean));
      reportDates = reportDates.filter(function(date) { return selectedDates.has(date); });
    }
    var recordsByDate = context && context.recordsByDate instanceof Map ? context.recordsByDate : null;
    var specialByDate = context && context.specialByDate instanceof Map ? context.specialByDate : null;
    var records = recordsByDate ? null :
      (context && Array.isArray(context.records) ? context.records : activeRecords()).filter(function (record) {
        return reportDates.includes(dateKey(record.date));
      });
    var specialSource = specialByDate ? null :
      (context && Array.isArray(context.special) ? context.special : specialCommitteeRecords()).filter(function (record) {
        return reportDates.includes(dateKey(record.date));
      });
    var assignments = assignmentMap(), maps = mapsForRoster(false);
    var floorSource = Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : [];
    var reserveSource = Array.isArray(reserveAssignmentsOverride) ? reserveAssignmentsOverride :
      (Array.isArray(state.reserveTeacherAssignments) ? state.reserveTeacherAssignments : []);
    return reportDates.map(function (date) {
      var dayRecords = recordsByDate
        ? (recordsByDate.get(date) || []).slice()
        : records.filter(function (record) { return record.date === date; });
      var specialDayRows = specialByDate
        ? (specialByDate.get(date) || []).slice()
        : specialSource.filter(function (record) { return dateKey(record.date) === date; });
      var periodMap = new Map();
      dayRecords.sort(function (a,b) {
        var order = {grade9:9,grade10:10,grade11:11,grade12:12};
        return (order[a.stageId] || 99) - (order[b.stageId] || 99) ||
          Number(a.committeeNum || 0) - Number(b.committeeNum || 0) ||
          (whatsappClockMinutes(a) || 0) - (whatsappClockMinutes(b) || 0);
      }).forEach(function (record) {
        var id = getExamPeriodId(record);
        var number = whatsappPeriodNumber(record);
        // When the schedule has no saved period ID, group records by the
        // inferred official clock period instead of merging every exam that
        // has a blank ID into one unclassified bucket.
        var key = id || (number ? '__inferred_period_' + number : '__unclassified__');
        if (!periodMap.has(key)) periodMap.set(key, {
          id:id || (number ? String(number) : ''), number:number, records:[], names:[], seenNames:new Set(),
          committeeDetails:[], floorNames:[],
          startTimes:new Set(), missingStartCount:0, missingSeats:[], label:''
        });
        var period = periodMap.get(key);
        period.records.push(record);
        var minutes = whatsappClockMinutes(record);
        if (minutes !== null) period.startTimes.add(minutes);
        else period.missingStartCount++;
        var saved = assignments.get(record.uid);
        var people = [
          resolveSavedPerson(saved,'inv1',maps),
          resolveSavedPerson(saved,'inv2',maps)
        ];
        var committeeMonitors = people.map(function (person,index) {
          return person && personKey(person) ? {
            name:val(person.name),
            role:index===0?'المراقب الأول':'المراقب الثاني'
          } : null;
        }).filter(Boolean);
        if (committeeMonitors.length) {
          var committeeNumber=val(record.committeeNum);
          var committeeLabel=val(record.committeeLabel);
          // Put the committee number in an explicit, consistent form for the
          // teacher-facing WhatsApp message while preserving its class/section label.
          if (committeeNumber) {
            var numberedCommitteePrefix=/^لجنة *(?:رقم *)?[0-9٠-٩۰-۹]+/;
            if (numberedCommitteePrefix.test(committeeLabel)) {
              committeeLabel=committeeLabel.replace(numberedCommitteePrefix,'لجنة رقم '+committeeNumber);
            } else {
              committeeLabel='لجنة رقم '+committeeNumber+(committeeLabel?' — '+committeeLabel:'');
            }
          }
          period.committeeDetails.push({
            uid:String(record.uid||''),
            label:committeeLabel||'لجنة',
            stage:gradeName(record.stageId,record),
            subject:val(record.subject),
            monitors:committeeMonitors
          });
        }
        people.forEach(function (person) {
          var keyOfPerson = personKey(person);
          if (!person || !keyOfPerson || period.seenNames.has(keyOfPerson)) return;
          period.seenNames.add(keyOfPerson);
          period.names.push(val(person.name));
        });
        var required = saved && saved.dashboardManualOverride &&
          [1,2].includes(Number(saved.dashboardManualOverride.requiredMonitorCount))
          ? Number(saved.dashboardManualOverride.requiredMonitorCount)
          : (typeof getRequiredMonitorCount === 'function' ? Number(getRequiredMonitorCount(record)) : NaN);
        var assigned = new Set(people.filter(Boolean).map(personKey)).size;
        if (Number.isFinite(required) && required > assigned) {
          period.missingSeats.push({
            committee:val(record.committeeNum),
            missing:required-assigned,
            stage:gradeName(record.stageId,record)
          });
        }
      });
      // Special committee duties follow the selected grades' actual schedule
      // periods. They are added to the same daily WhatsApp roster but never
      // copied into ordinary committee assignments.
      specialDayRows.forEach(function (special) {
        var start = whatsappClockMinutes(special);
        var end = timeMinutes(special.end);
        var stageIds = Array.isArray(special.stageIds) ? special.stageIds : [];
        var matchingExams = dayRecords.concat(
          context && context.scheduleByDate instanceof Map
            ? (context.scheduleByDate.get(date) || [])
            : (Array.isArray(state.examSchedule) ? state.examSchedule : []).filter(function (exam) {
                return dateKey(exam.date) === date;
              })
        ).filter(function (exam) {
          if (dateKey(exam.date) !== date || !stageIds.includes(String(exam.stageId || ''))) return false;
          var examStart = whatsappClockMinutes(exam), examEnd = timeMinutes(exam.end);
          return examStart !== null && examEnd !== null &&
            (special.segments || []).some(function (segment) {
              return examStart < Number(segment.endMin) && Number(segment.startMin) < examEnd;
            });
        });
        if (!matchingExams.length) matchingExams = [special];
        matchingExams.forEach(function (exam) {
          var id = exam === special ? '' : getExamPeriodId(exam);
          var number = whatsappPeriodNumber(exam) || whatsappPeriodNumber(special);
          var key = id || (number ? '__inferred_period_' + number : '__unclassified__');
          if (!periodMap.has(key)) periodMap.set(key, {
            id:id || (number ? String(number) : ''), number:number, records:[], names:[], seenNames:new Set(),
            committeeDetails:[], floorNames:[],
            startTimes:new Set(), missingStartCount:0, missingSeats:[], label:''
          });
          var period = periodMap.get(key);
          if (exam !== special && !period.records.some(function (row) {
            return String(row.id || row.examId || '') === String(exam.id || exam.examId || '');
          })) period.records.push(exam);
          if (start !== null) period.startTimes.add(start);
          [
            special.inv1 || (special.inv1Name || special.inv1ExternalName
              ? {id:'special-name:' + val(special.inv1Name || special.inv1ExternalName).toLocaleLowerCase('ar'),
                name:val(special.inv1Name || special.inv1ExternalName)} : null),
            special.requiredMonitorCount === 2
              ? (special.inv2 || (special.inv2Name || special.inv2ExternalName
                ? {id:'special-name:' + val(special.inv2Name || special.inv2ExternalName).toLocaleLowerCase('ar'),
                  name:val(special.inv2Name || special.inv2ExternalName)} : null))
              : null
          ].forEach(function (person) {
            var keyOfPerson = personKey(person);
            if (!person || !keyOfPerson || !val(person.name) || period.seenNames.has(keyOfPerson)) return;
            period.seenNames.add(keyOfPerson);
            period.names.push(val(person.name));
          });
        });
      });
      var periods = Array.from(periodMap.values()).sort(function (a,b) {
        if (a.number && b.number) return a.number-b.number;
        if (a.number) return -1;
        if (b.number) return 1;
        var at = a.startTimes.size === 1 ? Array.from(a.startTimes)[0] : Infinity;
        var bt = b.startTimes.size === 1 ? Array.from(b.startTimes)[0] : Infinity;
        return at-bt || String(a.id).localeCompare(String(b.id),'ar');
      });
      periods.forEach(function (period) {
        var first = period.records[0];
        period.label = period.number === 1 ? 'الفترة الأولى' :
          period.number === 2 ? 'الفترة الثانية' :
          (typeof getExamPeriodLabel === 'function' ? val(getExamPeriodLabel(first)) : '') ||
            (period.id ? 'الفترة ' + period.id : 'الفترة غير المحددة');
        period.startLabel = period.missingStartCount > 0
          ? 'وقت البدء غير مكتمل في الجدول'
          : period.startTimes.size === 1
            ? whatsappClockLabel(Array.from(period.startTimes)[0])
            : period.startTimes.size > 1 ? 'أوقات بدء مختلفة في الجدول' : 'وقت البدء غير مسجل في الجدول';
      });

      // Floor monitors are appended to the same period in which they were
      // assigned. They remain independent assignments and are shown as names only.
      var floorNames = [], seenFloor = new Set();
      periods.forEach(function (period) { period.floorNames = []; });
      floorSource.filter(function (item) {
        return item && dateKey(item.date) === date;
      }).forEach(function (item) {
        var periodId = val(item.periodId);
        var targetPeriod = periods.find(function (period) {
          return period.records.some(function (record) {
            var recordPeriodId = getExamPeriodId(record);
            return recordPeriodId === periodId || whatsappPeriodNumber(record) === Number(periodId);
          });
        });
        var person = item.displayName
          ? {id:'manual-floor:' + val(item.displayName).toLocaleLowerCase('ar'),name:val(item.displayName)}
          : maps.byId.get(val(item.teacherId));
        if (!person || !val(person.name)) return;
        var key = personKey(person);
        // Preserve floor duties on dates that have no committee period to attach to.
        if (!targetPeriod) {
          var unmatchedKey = key + '|unmapped|' + periodId;
          if (!key || seenFloor.has(unmatchedKey)) return;
          seenFloor.add(unmatchedKey);
          floorNames.push(val(person.name));
          return;
        }
        var periodPersonKey = key + '|' + String(targetPeriod.id || targetPeriod.number || periodId);
        if (!key || seenFloor.has(periodPersonKey)) return;
        seenFloor.add(periodPersonKey);
        floorNames.push(val(person.name));
        if (!targetPeriod.seenNames.has(key)) {
          targetPeriod.seenNames.add(key);
          targetPeriod.names.push(val(person.name));
        }
        targetPeriod.floorNames.push(val(person.name));
      });
      // Reserve teachers are part of the same period roster in WhatsApp.
      // They are deliberately appended as ordinary names with no reserve label.
      reserveSource.filter(function (item) {
        return item && dateKey(item.date) === date;
      }).forEach(function (item) {
        var periodId = val(item.periodId);
        var targetPeriod = periods.find(function (period) {
          return period.records.some(function (record) {
            var recordPeriodId = getExamPeriodId(record);
            return recordPeriodId === periodId || whatsappPeriodNumber(record) === Number(periodId);
          });
        });
        if (!targetPeriod) return;
        var teacherId = val(item.teacherId);
        var person = teacherId ? maps.byId.get(teacherId) : null;
        if (!person && val(item.displayName)) {
          person = {id:teacherId || ('reserve-name:' + val(item.displayName).toLocaleLowerCase('ar')),
            name:val(item.displayName)};
        }
        var name = val(person && person.name || item.displayName);
        var key = person ? personKey(person) : '';
        if (!key && name) key = 'reserve-name:' + name.normalize('NFKC').replace(/\s+/g,' ').trim().toLocaleLowerCase('ar');
        if (!name || !key || targetPeriod.seenNames.has(key)) return;
        targetPeriod.seenNames.add(key);
        targetPeriod.names.push(name);
      });
      // Correction release is a real teacher assignment for WhatsApp visibility,
      // but it is not an invigilation hour or a committee-monitoring day.
      var correctionEntries = [], correctionSeen = new Set();
      (Array.isArray(state.gradingReleaseSchedule) ? state.gradingReleaseSchedule : [])
        .filter(function (row) {
          return row && row.status === 'released' &&
            dateKey(row.releaseDate || row.savedReleaseDate || row.date) === date;
        })
        .forEach(function (row) {
          var groupId = val(row.groupId);
          var keys = Array.isArray(row.subjectMatchKeys) ? row.subjectMatchKeys :
            (Array.isArray(row.matchSubjects) ? row.matchSubjects : (row.subjectKey ? [row.subjectKey] : []));
          var stages = Array.isArray(row.stageIds) && row.stageIds.length ? row.stageIds :
            (row.stageId ? [row.stageId] : []);
          if (!groupId || !keys.length || !stages.length) return;
          var tokens = new Set();
          stages.forEach(function (stageId) {
            keys.forEach(function (subjectKey) {
              if (val(subjectKey)) tokens.add('__release__:' + groupId + '|' + stageId + '|' + val(subjectKey) +
                (row.releaseScope ? '|' + val(row.releaseScope) : ''));
            });
          });
          if (!tokens.size) return;
          var releaseMapForDate = {};
          releaseMapForDate[date] = tokens;
          maps.byId.forEach(function (person) {
            var teacher = person.source || person;
            if (!printCorrectionRowMatchesTeacherSpecialty(teacher, row) ||
                !ConstraintValidator.isGradingReleaseDay(teacher,date,releaseMapForDate)) return;
            var personId = personKey(person);
            var dedupeKey = personId + '|' + val(row.key || groupId);
            if (!personId || !val(person.name) || correctionSeen.has(dedupeKey)) return;
            correctionSeen.add(dedupeKey);
            correctionEntries.push({
              name:val(person.name),
              subject:val(row.subjectLabel || row.groupLabel || row.subject || 'تفريغ للتصحيح'),
              stage:val(row.stageLabel || (Array.isArray(row.stageLabels) ? row.stageLabels.join(' + ') : '') || '')
            });
          });
        });
      correctionEntries.sort(function (a,b) {
        return a.name.localeCompare(b.name,'ar') || a.subject.localeCompare(b.subject,'ar');
      });
      // Preserve all manual floor-monitor names even when a legacy/custom period
      // token cannot be matched to an active period record.
      return {
        date:date, day:dayName(date,(dayRecords[0] && dayRecords[0].day) ||
          (specialDayRows[0] && specialDayRows[0].day)),
        periods:periods, floorNames:floorNames, correctionEntries:correctionEntries,
        hasFirstPeriod:periods.some(function (period) { return period.number === 1; }),
        missingSeats:periods.reduce(function (all,period) { return all.concat(period.missingSeats); },[])
      };
    });
  }

  function whatsappDailyMessage(date, modelOverride) {
    var model = (Array.isArray(modelOverride) ? modelOverride : whatsappDailyModel(date))
      .find(function (item) { return item.date === dateKey(date); });
    if (!model) return '';
    // The message is a daily list of approved period rosters only. Committee
    // details, correction notes and reserve labels are intentionally omitted.
    var visiblePeriods = model.periods.filter(function (period) {
      return period.number === 1 || period.number === 2;
    });
    if (!visiblePeriods.length) return '';
    var dateParts = model.date.split('/');
    var formattedDate = dateParts.length === 3
      ? dateParts[2] + ' / ' + dateParts[1] + ' / ' + dateParts[0]
      : displayDate(model.date);
    var tomorrow = new Date();
    tomorrow.setHours(0,0,0,0);
    tomorrow.setDate(tomorrow.getDate() + 1);
    var titleDay = dateKey(tomorrow) === model.date ? 'غد' : model.day;
    var lines = [
      '*📋 كشف مراقبي الاختبارات ليوم ' + titleDay + '*',
      '━━━━━━━━━━━━━━',
      '> 📅 *اليوم:* `' + model.day + '`',
      '',
      '> 🗓 *التاريخ:* `' + formattedDate + '`',
      '━━━━━━━━━━━━━━'
    ];
    var periodDigits = {1:'1️⃣',2:'2️⃣'};
    visiblePeriods.forEach(function (period, index) {
      if (index) lines.push('──────────────');
      lines.push('');
      lines.push('*' + periodDigits[period.number] + ' مراقبو ' + period.label + '*');
      lines.push('> _⏰ يبدأ الاختبار الساعة:_ *' + period.startLabel + '*');
      lines.push('');
      lines.push(period.names.length
        ? period.names.map(function (name, nameIndex) {
            return (nameIndex + 1) + '. ' + name;
          }).join('\n')
        : 'لا توجد أسماء مراقبين مسندة في التكليفات المحفوظة.');
    });
    lines.push('');
    lines.push('*والله ولي التوفيق*');
    lines.push('━━━━━━━━━━━━━');
    return lines.join('\n');
  }
  function renderWhatsAppDailyControls(preferredDate) {
    var section = document.getElementById('official-print-center-controls');
    if (!section) return;
    var daysHost = section.querySelector('#official-whatsapp-days');
    var statusHost = section.querySelector('#official-whatsapp-status');
    var openButton = section.querySelector('[data-wa-open]');
    var copyButton = section.querySelector('[data-wa-copy]');
    if (!daysHost || !statusHost || !openButton || !copyButton) return;
    var dates = whatsappDailyDates();
    var selected = preferredDate || section.dataset.whatsappSelectedDate || '';
    if (!dates.includes(selected)) selected = dates[0] || '';
    var savedDays = selected ? whatsappDailyModel(selected) : [];
    var chosen = savedDays[0] || null;
    section.dataset.whatsappSelectedDate = selected;
    var printMode = document.getElementById('official-print-date-mode');
    if (printMode && printMode.value === 'single') {
      renderOfficialPrintSingleDates(selected);
    }
    daysHost.innerHTML = dates.map(function (date) {
      var active = date === selected;
      return '<button type="button" data-wa-date="' + esc(date) + '" aria-pressed="' + String(active) +
        '" class="rounded-lg border px-3 py-2 text-xs font-extrabold ' +
        (active ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-300 bg-white text-slate-800') +
        '">' + esc(dayName(date) + ' — ' + displayDate(date)) + '</button>';
    }).join('');
    var message = chosen ? whatsappDailyMessage(selected,savedDays) : '';
    var warnings = [];
    if (chosen && chosen.missingSeats.length) {
      warnings.push('تنبيه: توجد مقاعد مراقبة غير مسندة في ' +
        chosen.missingSeats.map(function (item) { return item.stage + ' لجنة ' + item.committee; }).join('، ') +
        '. راجع التكليفات قبل الإرسال.');
    }
    if (chosen && chosen.periods.some(function (period) { return period.startTimes.size !== 1 || period.missingStartCount > 0; })) {
      warnings.push('تنبيه: وقت بدء إحدى الفترات غير موحد أو غير مسجل؛ راجع جدول الاختبارات قبل الإرسال.');
    }
    statusHost.textContent = warnings.join(' ');
    copyButton.disabled = !message;
    var canShare = !!message && !!chosen && !chosen.missingSeats.length &&
      chosen.periods.every(function (period) { return period.startTimes.size === 1 && period.missingStartCount === 0; });
    openButton.disabled = !canShare;
  }

  function copyWhatsAppDailyMessage(date) {
    var message = whatsappDailyMessage(date,whatsappDailyModel(date));
    if (!message) return false;
    var status = document.getElementById('official-whatsapp-status');
    function report(ok) {
      if (status) status.textContent = ok ? 'تم نسخ الرسالة. راجعها قبل إرسالها.' : 'تعذر نسخ الرسالة تلقائيًا؛ يمكنك تحديد النص ونسخه يدويًا.';
    }
    if (root.navigator && root.navigator.clipboard && typeof root.navigator.clipboard.writeText === 'function') {
      root.navigator.clipboard.writeText(message).then(function () { report(true); }).catch(function () { report(false); });
      return true;
    }
    var input = document.createElement('textarea');
    input.value = message;
    input.setAttribute('readonly','');
    input.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(input);
    input.select();
    var copied = false;
    try { copied = document.execCommand('copy'); } catch (_) {}
    input.remove();
    report(copied);
    return copied;
  }

  function paperIsLandscape(kind) {
    return kind === 'matrix' || kind === 'hours';
  }

  function paginateHoursPreview(popupRoot,popup,pageHeightPx,verticalMarginMm) {
    var doc = popup && popup.document;
    var firstPage = popupRoot && popupRoot.querySelector('.oh-hours-document');
    var table = firstPage && firstPage.querySelector('.oh-table');
    var head = table && table.querySelector('thead');
    var body = table && table.querySelector('tbody');
    var rows = body ? Array.prototype.slice.call(body.rows || []) : [];
    var diagnostics = {
      ready:false,
      strategy:'measured-teacher-rows-with-repeated-table-head',
      pageHeightMm:210,
      verticalMarginMm:Number(verticalMarginMm) || 0,
      contentHeightMm:0,
      pageCount:0,
      rowCount:rows.length,
      rowCounts:[],
      rowFillRatios:[],
      overflowPageNumbers:[],
      pageHeaderCounts:[],
      officialHeaderCounts:[],
      kpiCounts:[],
      legendCounts:[]
    };
    if (!doc || !popupRoot || !firstPage || !table || !head || !body) {
      diagnostics.reason = 'hours-report-table-not-ready';
      return diagnostics;
    }
    if (firstPage.getAttribute('data-oh-pagination-ready') === 'true') {
      diagnostics.ready = true;
      diagnostics.pageCount = popupRoot.querySelectorAll('.oh-hours-document').length;
      diagnostics.rowCounts = Array.prototype.map.call(
        popupRoot.querySelectorAll('.oh-hours-document'),function(page) {
          return page.querySelectorAll('.oh-table tbody tr').length;
        });
      return diagnostics;
    }

    // Match the exact landscape PDF content width before measuring. PDF export
    // keeps an 8mm inset on each side inside the full 297mm A4 render container.
    popupRoot.style.setProperty('box-sizing','border-box','important');
    popupRoot.style.setProperty('padding','0 8mm','important');
    popupRoot.style.setProperty('transform','none','important');
    popupRoot.style.setProperty('transform-origin','top left','important');
    popupRoot.style.setProperty('margin-left','0','important');
    popupRoot.style.setProperty('margin-right','0','important');
    popupRoot.style.setProperty('margin-bottom','0','important');

    var margin = Math.max(0,Number(verticalMarginMm) || 8);
    var pageContentHeightMm = 210 - (margin * 2);
    var pageContentHeightPx = pageContentHeightMm * 96 / 25.4;
    var safetyPx = Math.max(4,1.5 * 96 / 25.4);
    diagnostics.contentHeightMm = pageContentHeightMm;
    diagnostics.contentHeightPx = pageContentHeightPx;

    if (!rows.length) {
      diagnostics.ready = true;
      diagnostics.pageCount = 1;
      diagnostics.rowCounts = [0];
      diagnostics.pageHeaderCounts = [head.querySelectorAll('tr').length];
      diagnostics.officialHeaderCounts = [firstPage.querySelectorAll('.official-header').length];
      diagnostics.kpiCounts = [firstPage.querySelectorAll('.oh-kpis').length];
      diagnostics.legendCounts = [firstPage.querySelectorAll('.oh-report-legend').length];
      firstPage.setAttribute('data-oh-pagination-ready','true');
      firstPage.setAttribute('data-oh-page-index','1');
      return diagnostics;
    }

    var firstPageRect = firstPage.getBoundingClientRect();
    var firstRowRect = rows[0].getBoundingClientRect();
    var firstRowStartOffset = firstRowRect.top - firstPageRect.top;

    // Measure the continuation-page table header plus one real teacher row
    // at the same content width. This avoids fixed row-count guesses and keeps
    // pages balanced when names or duty cards make some rows taller than others.
    var probe = doc.createElement('section');
    probe.className = 'oh-page oh-hours-document oh-hours-continuation';
    probe.style.setProperty('position','absolute','important');
    probe.style.setProperty('left','-10000px','important');
    probe.style.setProperty('top','0','important');
    probe.style.setProperty('visibility','hidden','important');
    probe.style.setProperty('pointer-events','none','important');
    probe.style.setProperty('width','100%','important');
    probe.style.setProperty('height','auto','important');
    probe.style.setProperty('min-height','0','important');
    probe.style.setProperty('max-height','none','important');
    probe.style.setProperty('margin','0','important');
    probe.style.setProperty('padding','0','important');
    probe.style.setProperty('overflow','visible','important');
    var probeTable = table.cloneNode(false);
    probeTable.appendChild(head.cloneNode(true));
    var probeBody = doc.createElement('tbody');
    var probeRow = rows[0].cloneNode(true);
    probeBody.appendChild(probeRow);
    probeTable.appendChild(probeBody);
    probe.appendChild(probeTable);
    popupRoot.appendChild(probe);
    var continuationRowStartOffset = 0;
    try {
      var probeRect = probe.getBoundingClientRect();
      var probeRowRect = probeRow.getBoundingClientRect();
      continuationRowStartOffset = probeRowRect.top - probeRect.top;
    } finally {
      if (probe.parentNode) probe.parentNode.removeChild(probe);
    }

    var firstCapacityPx = pageContentHeightPx - firstRowStartOffset - safetyPx;
    var continuationCapacityPx = pageContentHeightPx - continuationRowStartOffset - safetyPx;
    diagnostics.firstRowStartOffsetPx = firstRowStartOffset;
    diagnostics.continuationRowStartOffsetPx = continuationRowStartOffset;
    diagnostics.firstPageRowCapacityPx = firstCapacityPx;
    diagnostics.continuationRowCapacityPx = continuationCapacityPx;
    if (!Number.isFinite(firstCapacityPx) || !Number.isFinite(continuationCapacityPx) ||
        firstCapacityPx <= 0 || continuationCapacityPx <= 0) {
      diagnostics.reason = 'hours-report-page-has-no-usable-row-area';
      return diagnostics;
    }

    var rowHeights = rows.map(function(row) {
      var height = Number(row.getBoundingClientRect().height) || 0;
      return Math.max(1,height + 0.6);
    });
    var pageRows = [];
    var currentRows = [];
    var currentHeight = 0;
    var currentCapacity = firstCapacityPx;
    rows.forEach(function(row,index) {
      var rowHeight = rowHeights[index];
      if (currentRows.length && currentHeight + rowHeight > currentCapacity) {
        pageRows.push({rows:currentRows,usedHeight:currentHeight,capacity:currentCapacity});
        currentRows = [];
        currentHeight = 0;
        currentCapacity = continuationCapacityPx;
      }
      currentRows.push(row);
      currentHeight += rowHeight;
    });
    if (currentRows.length) {
      pageRows.push({rows:currentRows,usedHeight:currentHeight,capacity:currentCapacity});
    }
    if (!pageRows.length || pageRows.some(function(page) { return !page.rows.length; })) {
      diagnostics.reason = 'hours-report-pagination-produced-an-empty-page';
      return diagnostics;
    }

    function setPageGeometry(page,index) {
      page.setAttribute('data-oh-page-index',String(index + 1));
      page.setAttribute('data-oh-pagination-ready','true');
      page.style.setProperty('box-sizing','border-box','important');
      page.style.setProperty('height',pageContentHeightMm + 'mm','important');
      page.style.setProperty('min-height',pageContentHeightMm + 'mm','important');
      page.style.setProperty('max-height',pageContentHeightMm + 'mm','important');
      page.style.setProperty('margin','0','important');
      page.style.setProperty('overflow','visible','important');
      page.style.setProperty('break-inside','avoid','important');
      page.style.setProperty('page-break-inside','avoid','important');
      page.style.setProperty('break-after',index < pageRows.length - 1 ? 'page' : 'auto','important');
      page.style.setProperty('page-break-after',index < pageRows.length - 1 ? 'always' : 'auto','important');
    }

    firstPage.classList.add('oh-hours-paginated');
    setPageGeometry(firstPage,0);
    while (body.firstChild) body.removeChild(body.firstChild);
    pageRows[0].rows.forEach(function(row) { body.appendChild(row); });

    var pages = [firstPage];
    for (var pageIndex = 1; pageIndex < pageRows.length; pageIndex++) {
      var continuation = doc.createElement('section');
      continuation.className = 'oh-page oh-hours-document oh-hours-continuation oh-hours-paginated';
      var continuationTable = table.cloneNode(false);
      continuationTable.appendChild(head.cloneNode(true));
      var continuationBody = doc.createElement('tbody');
      pageRows[pageIndex].rows.forEach(function(row) { continuationBody.appendChild(row); });
      continuationTable.appendChild(continuationBody);
      continuation.appendChild(continuationTable);
      setPageGeometry(continuation,pageIndex);
      popupRoot.appendChild(continuation);
      pages.push(continuation);
    }

    diagnostics.pageCount = pages.length;
    diagnostics.rowCount = 0;
    pages.forEach(function(page,index) {
      var pageRowsNow = page.querySelectorAll('.oh-table tbody tr');
      var pageHead = page.querySelector('.oh-table thead');
      var pageRect = page.getBoundingClientRect();
      var lastRow = pageRowsNow.length ? pageRowsNow[pageRowsNow.length - 1] : null;
      var lastRowRect = lastRow ? lastRow.getBoundingClientRect() : null;
      var overflowPx = lastRowRect ? Math.max(0,lastRowRect.bottom - pageRect.bottom - 1) : 0;
      diagnostics.rowCounts.push(pageRowsNow.length);
      diagnostics.rowFillRatios.push(pageRows[index].capacity > 0
        ? Number((pageRows[index].usedHeight / pageRows[index].capacity).toFixed(3)) : 0);
      diagnostics.pageHeaderCounts.push(pageHead ? pageHead.querySelectorAll('tr').length : 0);
      diagnostics.officialHeaderCounts.push(page.querySelectorAll('.official-header').length);
      diagnostics.kpiCounts.push(page.querySelectorAll('.oh-kpis').length);
      diagnostics.legendCounts.push(page.querySelectorAll('.oh-report-legend').length);
      diagnostics.rowCount += pageRowsNow.length;
      if (overflowPx > 1 || !pageRowsNow.length) diagnostics.overflowPageNumbers.push(index + 1);
    });
    diagnostics.ready = diagnostics.rowCount === rows.length &&
      diagnostics.pageHeaderCounts.every(function(count) { return count === 1; }) &&
      diagnostics.officialHeaderCounts.every(function(count,index) { return count === (index === 0 ? 1 : 0); }) &&
      diagnostics.kpiCounts.every(function(count,index) { return count === (index === 0 ? 1 : 0); }) &&
      diagnostics.legendCounts.every(function(count,index) { return count === (index === 0 ? 1 : 0); }) &&
      diagnostics.overflowPageNumbers.length === 0;
    if (!diagnostics.ready) diagnostics.reason = 'hours-report-page-audit-failed';
    return diagnostics;
  }

  function pageMarginFor(kind) {
    if (kind === 'signature') return '9mm 10mm';
    if (kind === 'matrix') return '4.5mm';
    return kind === 'hours' ? '8mm' : '10mm';
  }

  function canPrintSignatureDates(dates) {
    // Printing uses the same unconditional official-output policy as the other
    // reports. Validate only that each requested day is a real calendar date;
    // readiness, correction-plan status and workspace draft state must not gate
    // the signed daily sheet. The actual content is still read from the official
    // snapshot by withPrintDataSnapshot().
    return Array.isArray(dates) && dates.length > 0 &&
      dates.every(function (date) { return !!dateParts(date); });
  }

  // The editable report is a popup-local projection of the authorized print
  // snapshot. No source record, teacher object, assignment, storage or API is
  // retained by reference. All edits go through the existing A4 renderer.
  function signaturePreviewDraft(dates) {
    var sheets = [];
    var roster = teacherRoster(false).map(function (person) {
      return {key:person.key,name:person.name};
    });
    // Build the identity index once; the previous per-seat some()/filter()
    // scans made name resolution quadratic for large school rosters.
    var rosterKeys = new Set();
    var rosterByName = new Map();
    roster.forEach(function(person) {
      rosterKeys.add(person.key);
      var matches = rosterByName.get(person.name) || [];
      matches.push(person);
      rosterByName.set(person.name,matches);
    });
    function nameKey(name, key) {
      if (!name) return '';
      if (key && (/^id:external:|^id:manual-|^manual:/.test(key) || rosterKeys.has(key))) return key;
      var matches = rosterByName.get(name) || [];
      return matches.length === 1 ? matches[0].key : (key || 'manual:' + name);
    }
    signatureHtml(dates,function(date,scope,title,periodId,period,model) {
      function row(record,special) {
        var first = val(record.inv1Name), second = Number(record.requiredMonitorCount) === 1 ? '' : val(record.inv2Name);
        var requiredMonitorCount = Number(record.requiredMonitorCount) === 1 ? 1 : 2;
        return {sourceUid:special ? '' : val(record.uid),
          sourceSpecialUid:special ? val(record.uid) : '',
          specialDate:special ? val(record.date) : '',
          specialStartMin:special ? Number(record.startMin) : null,
          specialEndMin:special ? Number(record.endMin) : null,
          specialPeriodId:special ? val(record.periodId) : '',
          specialStageIds:special ? (Array.isArray(record.stageIds) ? record.stageIds.map(String) : []) : [],
          specialRequiredMonitorCount:special ? requiredMonitorCount : null,
          specialInv1Id:special ? val(record.inv1Id) : '',
          specialInv2Id:special ? val(record.inv2Id) : '',
          specialInv1ExternalName:special ? val(record.inv1ExternalName) : '',
          specialInv2ExternalName:special ? val(record.inv2ExternalName) : '',
          specialInv1Manual:special ? record.inv1Manual === true : false,
          specialInv2Manual:special ? record.inv2Manual === true : false,
          committeeNum:special ? 'اللجنة الخاصة' : val(record.committeeNum),
          previewGrade:special ? '' : val(classCode(record)),subject:val(record.subject),
          requiredMonitorCount:requiredMonitorCount,
          inv1Name:first,inv2Name:second,
          inv1Key:special
            ? (record.inv1Id ? 'id:' + val(record.inv1Id) : nameKey(first,record.inv1Key || personKey(record.inv1)))
            : nameKey(first,record.inv1Key || personKey(record.inv1)),
          inv2Key:special
            ? (requiredMonitorCount === 1 ? '' : (record.inv2Id ? 'id:' + val(record.inv2Id) : nameKey(second,record.inv2Key || personKey(record.inv2))))
            : nameKey(second,record.inv2Key || personKey(record.inv2)),
          previewAdminExceptionKey:special && Array.isArray(record.adminManualDutyOverrideTeacherIds)
            ? (record.adminManualDutyOverrideTeacherIds.map(String).includes(String(record.inv1Id || ''))
                ? 'id:' + val(record.inv1Id)
                : record.adminManualDutyOverrideTeacherIds.map(String).includes(String(record.inv2Id || ''))
                  ? 'id:' + val(record.inv2Id) : '')
            : ''};
      }
      function duty(item) {
        return {name:val(item.name),key:nameKey(val(item.name),item.key),periodId:val(item.periodId),
          sourceIndexes:Array.isArray(item.sourceIndexes)?item.sourceIndexes.slice():[],
          subjectKeys:Array.isArray(item.subjectKeys)?item.subjectKeys.slice():[]};
      }
      sheets.push({date:date,scope:scope,title:title,periodId:periodId,period:period,
        country:'سلطنة عُمان',ministry:'وزارة التعليم',school:'مدرسة أبو دجانة الأنصاري للبنين',range:'(9-12)',term:termLabel(),
        model:{day:model.day,rows:model.rows.map(function (record) { return row(record,false); }),
          specialRows:model.specialRows.map(function (record) { return row(record,true); }),
          reserveTeachers:model.reserveTeachers.map(duty),floorMonitors:model.floorMonitors.map(duty)}});
    });
    var floorSubjects = [];
    try {
      var floorSnapshot = root.ExamFloorMonitorManagerAPI?.getCandidateSnapshot?.();
      floorSubjects = (floorSnapshot?.context?.exams || []).map(function(exam) {
        return {date:dateKey(exam.date),periodId:val(exam.periodId),subjectKey:val(exam.subjectKey),
          subject:val(exam.subject),periodLabel:val(exam.periodLabel)};
      });
    } catch (_) {}
    var floorSubjectSeen = new Set();
    floorSubjects = floorSubjects.filter(function(item) {
      var key = [item.date,item.periodId,item.subjectKey].join('|');
      if (floorSubjectSeen.has(key)) return false;
      floorSubjectSeen.add(key); return true;
    });
    sheets.forEach(function(sheet){ sheet.floorSubjects = floorSubjects; });
    return {sheets:sheets,roster:roster,floorSubjects:floorSubjects,
      officialVersion:Number(state.distributionVersion || 0),
      officialRevision:root.ExamDistributionWorkspace?.revision ?? null,
      canShowApproval:root.ExamDistributionWorkspace?.canShowSignaturePreviewApproval === true,
      canApproveOfficial:root.ExamDistributionWorkspace?.canApplySignaturePreview === true,
      approvalPreservesExistingEditDraft:root.ExamDistributionWorkspace?.hasSavedOfficialEditDraft === true,
      approvalBlockReason:val(root.ExamDistributionWorkspace?.signaturePreviewApprovalBlockReason)};
  }
  function signatureDraftHtml(sheets) {
    return sheets.map(function (sheet,index) {
      sheet.index = index;
      [sheet.model.rows,sheet.model.specialRows].forEach(function (rows) {
        rows.forEach(function (row,rowIndex) { row.previewIndex = rowIndex; });
      });
      return signaturePages(sheet.date,sheet.scope,sheet.title,sheet.periodId,sheet.period,undefined,sheet);
    }).join('');
  }
  function signatureDraftSlots(sheets, date) {
    var slots = [];
    sheets.forEach(function (sheet) {
      if (sheet.date !== date) return;
      [sheet.model.rows,sheet.model.specialRows].forEach(function (rows) {
        rows.forEach(function (row) {
          slots.push({sheet:sheet,row:row,name:'inv1Name',key:'inv1Key'});
          if (row.requiredMonitorCount === 2) slots.push({sheet:sheet,row:row,name:'inv2Name',key:'inv2Key'});
        });
      });
      [sheet.model.reserveTeachers,sheet.model.floorMonitors].forEach(function (rows) {
        rows.forEach(function (row) { slots.push({sheet:sheet,row:row,name:'name',key:'key'}); });
      });
    });
    return slots;
  }
  // Remove a seat from the print-only projection, retaining the other
  // person's identity and the combined signing area. A sole seat stays
  // available as a blank, editable slot rather than deleting its committee.
  function signatureDraftRemoveMonitor(row, position) {
    if (!row || (position !== 1 && position !== 2)) return false;
    var exceptionKey = String(row.previewAdminExceptionKey || '');
    if (row.requiredMonitorCount === 2) {
      if (position === 1) {
        var removedFirstKey = row.inv1Key;
        row.inv1Name = row.inv2Name;
        row.inv1Key = row.inv2Key;
        if (exceptionKey && exceptionKey === row.inv2Key) row.previewAdminExceptionKey = row.inv1Key;
        else if (exceptionKey && exceptionKey === removedFirstKey) delete row.previewAdminExceptionKey;
      }
      if (position === 2 && exceptionKey === row.inv2Key) delete row.previewAdminExceptionKey;
      row.inv2Name = '';
      row.inv2Key = '';
      row.requiredMonitorCount = 1;
      row.previewMergedMonitor = true;
      return true;
    }
    if (position !== 1) return false;
    row.inv1Name = '';
    row.inv1Key = '';
    delete row.previewAdminExceptionKey;
    return true;
  }
  function signatureDraftSyncSpecialCopies(sheets,row) {
    var uid = String(row && row.sourceSpecialUid || '');
    if (!uid) return;
    sheets.forEach(function(sheet) {
      (sheet.model.specialRows || []).forEach(function(copy) {
        if (copy === row || String(copy.sourceSpecialUid || '') !== uid) return;
        ['inv1Name','inv1Key','inv2Name','inv2Key','previewAdditionalDutyKey','previewAdminExceptionKey'].forEach(function(key) {
          if (Object.prototype.hasOwnProperty.call(row,key)) copy[key] = row[key];
          else delete copy[key];
        });
        copy.requiredMonitorCount = row.requiredMonitorCount;
        if (row.previewMergedMonitor === true) copy.previewMergedMonitor = true;
        else delete copy.previewMergedMonitor;
      });
    });
  }
  function signatureDraftAssign(sheets,slot,person,assignmentMode) {
    var previous = {name:slot.row[slot.name],key:slot.row[slot.key]};
    if (person.key === previous.key && person.name === previous.name &&
        assignmentMode !== 'admin-exception') {
      if (String(slot.row.previewAdminExceptionKey || '') === String(previous.key || '')) {
        delete slot.row.previewAdminExceptionKey;
        signatureDraftSyncSpecialCopies(sheets,slot.row);
        return 'admin-exception-cleared';
      }
      return false;
    }
    var isCommitteeSeat = slot.name === 'inv1Name' || slot.name === 'inv2Name';
    var matches = isCommitteeSeat && person.key && slot.sheet.date ? signatureDraftSlots(sheets,slot.sheet.date).filter(function (other) {
      return (other.name === 'inv1Name' || other.name === 'inv2Name') &&
        !(other.row === slot.row && other.key === slot.key) &&
        !(slot.row.sourceSpecialUid && other.row.sourceSpecialUid === slot.row.sourceSpecialUid) &&
        other.row[other.key] === person.key;
    }) : [];
    // A teacher may legitimately appear twice on one date in different periods.
    // Only committee seats participate in automatic swapping; reserve/floor
    // entries are independent ledgers and must never steal a committee seat.
    var swap = !isCommitteeSeat || assignmentMode === 'additional' ||
      assignmentMode === 'admin-exception' ? null :
      (matches.find(function (other) { return other.sheet === slot.sheet; }) ||
       matches.find(function (other) { return other.sheet.periodId === slot.sheet.periodId; }) || matches[0]);
    if (swap) {
      if (assignmentMode === 'move') {
        if (swap.row === slot.row) return false;
        if (!swap.row.sourceSpecialUid) signatureDraftRemoveMonitor(swap.row,swap.name==='inv1Name'?1:2);
        else { swap.row[swap.name]=''; swap.row[swap.key]=''; }
        delete swap.row.previewAdditionalDutyKey;
        delete swap.row.previewAdminExceptionKey;
      } else {
        swap.row[swap.name] = previous.name;
        swap.row[swap.key] = previous.key;
        delete swap.row.previewAdminExceptionKey;
      }
      signatureDraftSyncSpecialCopies(sheets,swap.row);
    }
    slot.row[slot.name] = person.name;
    slot.row[slot.key] = person.key;
    // Preserve the administrator's explicit "additional duty" choice for
    // the official approval adapter. It is never printed and is not a waiver
    // by itself; the authoritative planner still checks every date and time.
    if (assignmentMode === 'additional' && person.key) slot.row.previewAdditionalDutyKey = person.key;
    else delete slot.row.previewAdditionalDutyKey;
    if (assignmentMode === 'admin-exception' && /^id:.+/.test(String(person.key || '')))
      slot.row.previewAdminExceptionKey = person.key;
    else delete slot.row.previewAdminExceptionKey;
    signatureDraftSyncSpecialCopies(sheets,slot.row);
    return !!swap;
  }
  function installSignatureEditor(popup, printable, draft, fit) {
    var doc = popup.document, sheets = draft.sheets, original = JSON.stringify(sheets), undo = [];
    var toolbar = doc.getElementById('official-preview-toolbar');
    var style = doc.createElement('style');
    style.textContent = '@media screen{#official-preview-toolbar button,#official-preview-toolbar select{font:700 13px Arial;padding:8px;border-radius:7px;max-width:100%}#official-preview-toolbar select{color:#0b192c;background:white}#signature-edit-status{flex-basis:100%;min-width:0;text-align:center;font-size:12px;overflow-wrap:anywhere}#official-exam-print-root [data-sig-field]{cursor:pointer}#signature-editor{position:fixed;inset:0;z-index:100000;background:#0b192c88;display:grid;place-items:center;padding:12px;box-sizing:border-box}#signature-editor[hidden]{display:none!important}#signature-editor form{width:min(440px,100%);max-height:86vh;overflow:auto;background:white;border-radius:12px;padding:16px;box-sizing:border-box;color:#0b192c;font:14px Arial;text-align:right}#signature-editor label{display:grid;gap:5px;margin:10px 0}#signature-editor input,#signature-editor select,#signature-editor button{font:inherit;padding:9px;border:1px solid #94a3b8;border-radius:6px;box-sizing:border-box;max-width:100%}#signature-editor select,#signature-editor input{width:100%}#signature-editor button{cursor:pointer;margin:4px;background:#fff}#signature-editor button[type=submit]{background:#064e3b;color:white}#signature-editor .sig-editor-actions{display:flex;flex-wrap:wrap;gap:5px}}@media print{#signature-editor{display:none!important}}';
    doc.head.appendChild(style);
    var panel = doc.createElement('div');
    panel.id = 'signature-editor'; panel.hidden = true;
    panel.setAttribute('role','dialog'); panel.setAttribute('aria-modal','true');
    doc.body.appendChild(panel);
    function element(tag,text,parent) {
      var node = doc.createElement(tag);
      if (text != null) node.textContent = text;
      if (parent) parent.appendChild(node);
      return node;
    }
    function button(label,parent,handler) {
      var node = element('button',label,parent); node.type='button';
      node.addEventListener('click',function () { if (!printing) handler(); });
      return node;
    }
    var selected = element('select',null,toolbar);
    selected.setAttribute('aria-label','صفحة أو فترة للتعديل');
    selected.addEventListener('change',function(){var header=printable.querySelector('[data-sig-sheet="'+Number(selected.value)+'"][data-sig-field="header"]');if(header)header.scrollIntoView({block:'center'});});
    var statusText = draft.canShowApproval
      ? (draft.canApproveOfficial
          ? 'التعديلات لا تمس النظام قبل اعتمادها رسمياً. يمكنك اعتمادها من الزر المخصص بعد المراجعة.'
          : 'الحفظ الرسمي غير متاح حالياً: ' +
            val(draft.approvalBlockReason || 'تعذر التحقق من جاهزية النسخة الرسمية.'))
      : 'اضغط على أي اسم أو بيانات لجنة أو ترويسة للتعديل. التعديلات لهذه النسخة فقط.';
    var status = element('span',statusText,toolbar);
    status.id = 'signature-edit-status';
    status.id = 'signature-edit-status'; status.setAttribute('role','status');
    function remember() { undo.push(JSON.stringify(sheets)); if (undo.length > 50) undo.shift(); }
    function restore(value) { sheets.splice.apply(sheets,[0,sheets.length].concat(JSON.parse(value))); }
    var fitScheduled = false;
    function scheduleFit() {
      if (fitScheduled) return;
      fitScheduled = true;
      var runFit = function() {
        fitScheduled = false;
        fit();
      };
      if (typeof popup.requestAnimationFrame === 'function') popup.requestAnimationFrame(runFit);
      else popup.setTimeout(runFit,0);
    }
    function render(message, keepMarkup) {
      var index = Number(selected.value || 0);
      if (!keepMarkup) printable.innerHTML = signatureDraftHtml(sheets);
      selected.replaceChildren();
      sheets.forEach(function (sheet,i) {
        var option = element('option',(i+1)+'. '+(displayDate(sheet.date)||'بدون تاريخ')+' — '+(sheet.period||'بدون فترة')+' — '+sheet.title,selected);
        option.value=String(i);
      });
      selected.value=String(Math.min(index,sheets.length-1));
      var heading=toolbar.querySelector('strong');
      if(heading)heading.textContent='كشف المراقبة اليومي — '+sheets.length+' كشف';
      if (message) status.textContent=message;
      // Batch forced layout after the DOM update so each Apply action does not
      // synchronously block the popup's input thread while measuring every page.
      scheduleFit();
    }
    function current() { return sheets[Number(selected.value)]; }
    function dialog(title) {
      panel.replaceChildren(); panel.hidden=false;
      var form=element('form',null,panel);
      element('h2',title,form);
      var error=element('p','',form); error.setAttribute('role','alert'); error.hidden=true;
      error.style.color='#991b1b';
      var actions=element('div',null,form); actions.className='sig-editor-actions';
      var save=element('button','تطبيق',actions); save.type='submit';
      button('إلغاء',actions,function(){panel.hidden=true;});
      function input(label,value,type,max) {
        var wrapper=element('label',label,null); form.insertBefore(wrapper,actions);
        var node=element('input',null,wrapper); node.type=type||'text'; node.value=value||'';
        if (max) node.maxLength=max;
        return node;
      }
      function select(label,values,value) {
        var wrapper=element('label',label,null); form.insertBefore(wrapper,actions);
        var node=element('select',null,wrapper);
        values.forEach(function (item) { var option=element('option',item.label,node); option.value=item.value; });
        node.value=value; return node;
      }
      function done(callback) {
        form.addEventListener('submit',function(event) {
          event.preventDefault(); if (printing) return;
          remember(); error.hidden=true; var message=callback();
          if (message === false) { undo.pop(); return; }
          panel.hidden=true; render(message || 'تم تعديل نسخة الطباعة.');
        });
      }
      popup.setTimeout(function(){var first=form.querySelector('input,select,button');if(first&&!panel.hidden)first.focus();},0);
      return {form:form,actions:actions,input:input,select:select,done:done,fail:function(message){error.textContent=message;error.hidden=false;return false;}};
    }
    function headers(sheet) {
      var d=dialog('بيانات الكشف');
      var date=d.input('التاريخ',sheet.date.replace(/\//g,'-'),'date');
      var day=d.input('اليوم',sheet.model.day,'text',30);
      date.addEventListener('change',function(){day.value=dayName(date.value);});
      var period=d.input('الفترة',sheet.period,'text',36), title=d.input('عنوان الكشف',sheet.title,'text',70);
      var term=d.input('الفصل / الدور',sheet.term,'text',60);
      var country=d.input('الدولة',sheet.country,'text',30), ministry=d.input('الوزارة',sheet.ministry,'text',40);
      var school=d.input('المدرسة',sheet.school,'text',70), range=d.input('نطاق الصفوف',sheet.range,'text',15);
      d.done(function(){sheet.date=dateKey(date.value);sheet.model.day=val(day.value);sheet.period=val(period.value);sheet.title=val(title.value);
        sheet.term=val(term.value);sheet.country=val(country.value);sheet.ministry=val(ministry.value);sheet.school=val(school.value);sheet.range=val(range.value);});
    }
    function committee(sheet,rows,row,isSpecial) {
      var d=dialog('بيانات اللجنة');
      var number=d.input(isSpecial?'اسم اللجنة':'رقم اللجنة',row.committeeNum,'text',20);
      var grade=isSpecial?null:d.input('الصف / الشعبة',row.previewGrade,'text',15);
      var subject=isSpecial?null:d.input('المادة',row.subject,'text',100);
      var count=d.select('عدد المراقبين',[{value:'1',label:'مراقب واحد'},{value:'2',label:'مراقبان'}],String(row.requiredMonitorCount));
      var sources = !isSpecial && !rows.includes(row) && draft.canApproveOfficial
        ? rows.filter(function(item){return item.sourceUid && !item.sourceUid.includes(':emergency:');}) : [];
      var parent = sources.length ? d.select('ربط اللجنة الطارئة باختبار في هذه الفترة',
        [{value:'',label:'إضافة للطباعة فقط'}].concat(sources.map(function(item){
          return {value:item.sourceUid,label:item.previewGrade+' — '+item.subject+' (لجنة '+item.committeeNum+')'};
        })), '') : null;
      if (parent) parent.addEventListener('change',function(){
        var source = sources.find(function(item){return item.sourceUid===parent.value;});
        grade.readOnly=subject.readOnly=!!source;
        if(source){grade.value=source.previewGrade;subject.value=source.subject;}
      });
      if (rows.includes(row)) button('حذف اللجنة',d.actions,function(){
        remember();rows.splice(rows.indexOf(row),1);panel.hidden=true;render('حُذفت اللجنة من نسخة الطباعة فقط.');
      });
      d.done(function(){row.committeeNum=val(number.value);if(grade)row.previewGrade=val(grade.value);if(subject)row.subject=val(subject.value);
        if (parent && parent.value) row.emergencyParentUid=parent.value;
        var requestedCount=Number(count.value);
        if(requestedCount===1 && row.requiredMonitorCount===2) signatureDraftRemoveMonitor(row,2);
        else if(requestedCount===2){row.requiredMonitorCount=2;delete row.previewMergedMonitor;}
        if(!rows.includes(row))rows.push(row);});
    }
    function editName(sheet,row,name,key,rows) {
      var d=dialog('اختيار اسم المراقب');
      var search=d.input('البحث في جميع الأسماء','','search');
      var choices=element('label','المراقب',null);d.form.insertBefore(choices,d.actions);
      var list=element('select',null,choices);list.size=7;
      var manual=d.input('آخر — الاسم اليدوي','','text',100);
      var assignmentModeOptions=[
        {value:'swap',label:'تبديل الاسمين (الافتراضي)'},
        {value:'move',label:'نقل من اللجنة السابقة دون تبديل'},
        {value:'additional',label:'إبقاء التكليف السابق وإضافة تكليف لهذه النسخة'}
      ];
      if (draft.canShowApproval === true) assignmentModeOptions.push({
        value:'admin-exception',
        label:'استثناء إداري شامل — تجاوز جميع قيود هذا المعلم لهذه اللجنة'
      });
      var assignmentMode=!rows && (name==='inv1Name'||name==='inv2Name')
        ? d.select('إذا كان الاسم مكلفاً في اليوم نفسه',assignmentModeOptions,'swap') : null;
      var selectedKey=row[key]||'';
      var addingFloor = rows === sheet.model.floorMonitors && !Array.isArray(row.sourceIndexes);
      var addingReserve = rows === sheet.model.reserveTeachers && !Array.isArray(row.sourceIndexes);
      var floorSubject = null;
      if (addingFloor) {
        var subjectOptions = draft.floorSubjects.filter(function(item) {
          return dateKey(item.date) === dateKey(sheet.date) && val(item.periodId) === val(sheet.periodId);
        });
        floorSubject = d.select('المادة / مجموعة الاختبار',
          [{value:'',label:'اختر المادة / مجموعة الاختبار'}].concat(subjectOptions.map(function(item) {
            return {value:item.subjectKey,label:item.subject + (item.periodLabel ? ' — ' + item.periodLabel : '')};
          })), subjectOptions.length === 1 ? subjectOptions[0].subjectKey : '');
        if (!subjectOptions.length) floorSubject.disabled = true;
      }
      function options() {
        var query=val(search.value).toLocaleLowerCase('ar');
        list.replaceChildren();
        [{key:'',name:'ترك الخانة فارغة'}].concat(draft.roster.filter(function(person){return person.name.toLocaleLowerCase('ar').includes(query);}),[{key:'manual-option',name:'آخر — إدخال اسم يدوي'}]).forEach(function(person){
          var opt=element('option',person.name,list);opt.value=person.key;
        });
        list.value=Array.from(list.options).some(function(opt){return opt.value===selectedKey;})?selectedKey:'';
        manual.disabled=list.value!=='manual-option';
      }
      if(selectedKey&&!draft.roster.some(function(person){return person.key===selectedKey;})){selectedKey='manual-option';manual.value=row[name]||'';}
      options();search.addEventListener('input',options);
      list.addEventListener('change',function(){selectedKey=list.value;manual.disabled=selectedKey!=='manual-option';if(!manual.disabled)manual.focus();});
      if(rows&&rows.includes(row))button('حذف الاسم والخانة',d.actions,function(){remember();rows.splice(rows.indexOf(row),1);panel.hidden=true;render('حُذف الاسم من نسخة الطباعة فقط.');});
      if(!rows && (name==='inv1Name'||name==='inv2Name')) {
        if (row.sourceSpecialUid) {
          button('إخلاء اسم المراقب مع إبقاء عدد المقاعد',d.actions,function(){
            remember();
            var clearedKey = String(row[key] || '');
            row[name]='';row[key]='';delete row.previewAdditionalDutyKey;
            if (String(row.previewAdminExceptionKey || '') === clearedKey) delete row.previewAdminExceptionKey;
            signatureDraftSyncSpecialCopies(sheets,row);
            panel.hidden=true;render('أُخلي اسم المراقب في المعاينة؛ سيبقى عدد المقاعد كما هو عند الاعتماد.');
          });
        } else {
          button(row.requiredMonitorCount===2?'حذف المراقب ودمج الخانتين':'حذف الاسم وإبقاء الخانة فارغة',d.actions,function(){
            remember();signatureDraftRemoveMonitor(row,name==='inv1Name'?1:2);
            panel.hidden=true;render('تم حذف المراقب من نسخة الطباعة فقط.');
          });
          if(row.requiredMonitorCount===1) button('إضافة خانة مراقب ثانٍ',d.actions,function(){
            remember();row.requiredMonitorCount=2;delete row.previewMergedMonitor;
            panel.hidden=true;render('أُضيفت خانة مراقب ثانٍ فارغة.');
          });
        }
      }
      d.done(function(){
        var typed=val(manual.value);
        // Keep the explicit manual choice even if the native select's value is
        // transiently cleared during popup focus/submit. The change handler is
        // the authoritative local selection and is kept in sync with the list.
        var selectedValue = String(list.value || selectedKey || '');
        // The select can lose its native value on popup/WebView submit even
        // though the enabled manual input still holds the administrator's text.
        // Only trust the input as a fallback when it is enabled and non-empty.
        var manualSelected = selectedValue === 'manual-option' ||
          (manual.disabled === false && !!typed);
        var person=manualSelected?{name:typed,key:typed?'manual:'+typed:''}:
          (draft.roster.find(function(item){return item.key===selectedValue;})||{name:'',key:''});
        if (addingReserve || addingFloor) {
          if (!person.key || !person.name) return d.fail('اختر اسم المعلم أولاً.');
          if (manualSelected && draft.roster.some(function(item){
            return item.name.trim().replace(/\s+/g,' ') === person.name.trim().replace(/\s+/g,' ');
          })) return d.fail('هذا الاسم موجود في الدليل؛ اختر المعلم من القائمة.');
          if (rows.some(function(item){return item.key===person.key || val(item.name)===person.name;})) return d.fail('هذا الاسم موجود بالفعل في هذا السجل.');
        }
        if (addingFloor && !val(floorSubject?.value)) {
          return d.fail('اختر مادة أو مجموعة اختبار لربط مراقب الدور بها.');
        }
        if (addingReserve) { row.periodId = sheet.periodId; row.sourceIndexes = []; row.subjectKeys = []; }
        if (addingFloor) {
          row.periodId = sheet.periodId; row.sourceIndexes = [];
          row.subjectKeys = [val(floorSubject.value)]; row.subjectKey = val(floorSubject.value);
        }
        if (rows && !addingReserve && !addingFloor && manualSelected) {
          if (person.name === row[name]) person.key = row[key];
          else return d.fail('لتغيير اسم يدوي محفوظ، احذف صفه ثم أضف الاسم الجديد.');
        }
        var mode=assignmentMode ? assignmentMode.value : 'swap';
        var additional=mode==='additional';
        var adminException=mode==='admin-exception';
        if (adminException && (!/^id:.+/.test(String(person.key || '')) || !person.name))
          return d.fail('الاستثناء الإداري الشامل يتطلب اختيار معلم مسجل من دليل المدرسة، ولا يقبل اسماً يدوياً أو خانة فارغة.');
        var swapped=signatureDraftAssign(sheets,{sheet:sheet,row:row,name:name,key:key},person,mode);
        if (swapped === 'admin-exception-cleared')
          return 'تم إلغاء الاستثناء الإداري لهذا المعلم في هذه اللجنة.';
        if (swapped && mode==='move') return 'نُقل الاسم. راجع مقاعد اللجنة السابقة قبل الاعتماد.';
        if(rows&&!rows.includes(row)) rows.push(row);
        if (adminException) return 'تم اختيار استثناء إداري شامل لهذا المعلم في هذه اللجنة. سيُسجل السبب واللجان المتأثرة عند الاعتماد الرسمي.';
        if(additional)return 'أُضيف التكليف دون تبديل سابق في نسخة الطباعة فقط؛ لم يُعتمد داخل النظام.';
        return swapped?'تم تبديل الاسمين تلقائيًا في اليوم نفسه.':'تم تحديث الاسم في نسخة الطباعة فقط.';
      });
    }
    function newCommittee(sheet) {
      committee(sheet,sheet.model.rows,{committeeNum:'',previewGrade:'',subject:'',requiredMonitorCount:2,inv1Name:'',inv2Name:'',inv1Key:'',inv2Key:''},false);
    }
    if (draft.canShowApproval === true) {
      var approvalButton = button('اعتماد التعديلات داخل النظام',toolbar,async function(){
        if (printing || approvalButton.disabled || !root.ExamDistributionWorkspace ||
            typeof root.ExamDistributionWorkspace.applySignaturePreview !== 'function') return;
        var reason = popup.prompt('اكتب سبب الاعتماد الإداري. سيظهر السبب في سجل عمليات الكنترول.','اعتذار مراقب / تعديل تكليف');
        if (!reason || !String(reason).trim()) {
          status.textContent = 'لم يُحفظ التعديل. يجب كتابة سبب الاعتماد.';
          return;
        }
        if (!popup.confirm('سيبدأ الآن فحص التعديل والتحقق من شروط الاعتماد. لن يصبح التعديل رسمياً إلا بعد ظهور رسالة «تم الاعتماد رسمياً» مع تأكيد المزامنة. عند رفض أي فحص سيبقى التوزيع الرسمي كما هو. هل تريد بدء الفحص؟')) {
          status.textContent = 'أُلغي الاعتماد قبل الحفظ. التعديلات في هذه النافذة فقط.';
          return;
        }
        approvalButton.disabled = true;
        // Freeze the exact draft sent for approval. Editing or closing during
        // the request must not turn unsaved changes into an apparent success.
        var pausedControls = Array.from(toolbar.querySelectorAll('button,select')).filter(function(control){
          return control !== approvalButton && !control.disabled;
        });
        pausedControls.forEach(function(control){control.disabled=true;});
        printable.inert=true; panel.inert=true;
        var savingGuard = function(event){event.preventDefault();event.returnValue='';};
        popup.addEventListener('beforeunload',savingGuard);
        var originalLabel = approvalButton.textContent;
        approvalButton.textContent = 'جارٍ التحقق والاعتماد...';
        status.textContent = 'يُفحص التوزيع والتعارضات والصلاحية ثم يُرسل الاعتماد عبر المزامنة الرسمية.';
        try {
          var result = await root.ExamDistributionWorkspace.applySignaturePreview({
            originalSheets:JSON.parse(original),
            editedSheets:JSON.parse(JSON.stringify(sheets)),
            officialVersion:draft.officialVersion,
            officialRevision:draft.officialRevision,
            reason:String(reason).trim()
          });
          if (!result || result.ok !== true) {
            var failureStageText = result && result.failureStage
              ? ' • مرحلة الفحص: ' + val(result.failureStage)
              : '';
            var draftPersistenceText = result && result.draftPersisted === true
              ? ' تم حفظ نسخة التعديل في المسودة للمراجعة؛ لم يتغير التوزيع الرسمي.'
              : ' لم يتغير التوزيع الرسمي، وتعذر تأكيد حفظ المسودة السحابية تلقائياً.';
            status.textContent = (result && result.reason
              ? 'لم يُعتمد التعديل رسمياً: ' + result.reason
              : 'لم يكتمل الاعتماد. بقي التوزيع الرسمي دون تغيير.') +
              failureStageText + draftPersistenceText;
            approvalButton.disabled = false;
            approvalButton.textContent = originalLabel;
            return;
          }
          sheets.forEach(function(sheet){
            [sheet.model.rows || [],sheet.model.specialRows || []].forEach(function(rows){
              rows.forEach(function(row){
                delete row.previewAdditionalDutyKey;
                delete row.previewAdminExceptionKey;
              });
            });
          });
          original = JSON.stringify(sheets);
          draft.officialVersion = Number(result.distributionVersion || draft.officialVersion);
          draft.officialRevision = Number(result.revision || draft.officialRevision);
          status.textContent = 'تم الاعتماد رسمياً. اللجان المحدّثة: ' + result.changedCommitteeCount +
            ' • الاحتياط: ' + Number(result.changedReserveCount || 0) +
            ' • مراقبو الدور: ' + Number(result.changedFloorCount || 0) +
            ' • اللجنة الخاصة: ' + Number(result.changedSpecialSeatCount || 0) +
            ' • إصدار التوزيع: ' + draft.officialVersion + ' • المزامنة مؤكدة.';
          approvalButton.disabled = true;
          approvalButton.textContent = 'تم الاعتماد رسمياً';
          if (typeof result.undoApproval === 'function') {
            var revert = button('تراجع عن الاعتماد الرسمي',toolbar,async function(){
              if (!popup.confirm('ستُعاد تكليفات ما قبل هذا الاعتماد وتُحفظ بإصدار جديد بعد التحقق، ثم يُغلق الكشف. هل تؤكد التراجع؟')) return;
              revert.disabled=true;
              try {
                var restored = await result.undoApproval();
                if (restored && restored.ok) { popup.close(); return; }
                status.textContent='تعذر التراجع: '+val(restored && restored.reason);
              } catch(error) { status.textContent='تعذر تأكيد التراجع: '+val(error && error.message); }
              revert.disabled=false;
            });
          }
        } catch (error) {
          status.textContent = 'تعذر تأكيد الاعتماد: ' + val(error && error.message || error);
          approvalButton.disabled = false;
          approvalButton.textContent = originalLabel;
        } finally {
          popup.removeEventListener('beforeunload',savingGuard);
          printable.inert=false; panel.inert=false;
          pausedControls.forEach(function(control){control.disabled=false;});
        }
      });
      approvalButton.id = 'signature-approve-official';
      approvalButton.setAttribute('data-signature-approve-official','true');
      approvalButton.disabled = draft.canApproveOfficial !== true;
      if (approvalButton.disabled) approvalButton.setAttribute('aria-disabled','true');
      approvalButton.title = draft.canApproveOfficial
        ? 'اعتماد رسمي لمدير النظام العام فقط، بعد فحص التعارضات'
        : val(draft.approvalBlockReason || 'الحفظ الرسمي غير متاح حالياً.');
      if (draft.canApproveOfficial && draft.approvalPreservesExistingEditDraft) {
        status.textContent = 'توجد مسودة تعديل سابقة محفوظة؛ سيُحتفظ بها في أرشيف الاسترداد قبل اعتماد هذا الكشف، ولن تُستبدل بصمت.';
      }
    }
    button('تحميل Word المعدّل',toolbar,function(){
      panel.hidden=true;
      try {
        // Export exactly the current rendered draft, not a fresh cloud snapshot.
        var bytes=createSignatureDocx(printable.innerHTML);
        var blob=new popup.Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
        var url=popup.URL.createObjectURL(blob);
        var link=element('a',null,doc.body);
        link.href=url;link.download='كشف المراقبة اليومي_معدّل.docx';
        link.style.display='none';link.click();link.remove();
        root.setTimeout(function(){popup.URL.revokeObjectURL(url);},60000);
        status.textContent='تم تجهيز ملف Word بالتعديلات الحالية.';
      } catch(error) { status.textContent='تعذر إنشاء ملف Word: '+val(error&&error.message||error); }
    });
    button('بيانات الكشف',toolbar,function(){if(current())headers(current());});
    button('إضافة لجنة',toolbar,function(){if(current())newCommittee(current());});
    button('إضافة احتياط',toolbar,function(){var sheet=current();if(sheet)editName(sheet,{name:'',key:''},'name','key',sheet.model.reserveTeachers);});
    button('إضافة مراقب دور',toolbar,function(){var sheet=current();if(sheet)editName(sheet,{name:'',key:''},'name','key',sheet.model.floorMonitors);});
    button('صفحة جديدة',toolbar,function(){
      var sheet=current();if(!sheet)return;
      remember();var copy=JSON.parse(JSON.stringify(sheet));
      copy.model.rows=[{committeeNum:'',previewGrade:'',subject:'',requiredMonitorCount:2,inv1Name:'',inv2Name:'',inv1Key:'',inv2Key:''}];
      copy.model.specialRows=[];copy.model.reserveTeachers=[];copy.model.floorMonitors=[];sheets.push(copy);
      render('أُضيفت صفحة جديدة. عدّل اليوم والتاريخ والفترة وبيانات اللجنة.');selected.value=String(sheets.length-1);headers(copy);
    });
    button('تكرار الكشف',toolbar,function(){if(current()){remember();sheets.push(JSON.parse(JSON.stringify(current())));render();selected.value=String(sheets.length-1);}});
    button('حذف الكشف',toolbar,function(){if(sheets.length>1&&popup.confirm('حذف الكشف المحدد من نسخة الطباعة؟')){remember();sheets.splice(Number(selected.value),1);render();}});
    button('تراجع',toolbar,function(){if(undo.length){restore(undo.pop());render('تم التراجع.');}});
    button('استعادة الأصلي',toolbar,function(){if(popup.confirm('إلغاء التعديلات واستعادة الكشف الأصلي؟')){remember();restore(original);render('تمت استعادة الكشف الأصلي.');}});
    printable.addEventListener('click',function(event){
      if(printing)return;
      var target=event.target.closest('[data-sig-field]');if(!target)return;
      var sheet=sheets[Number(target.dataset.sigSheet)], field=target.dataset.sigField, index=Number(target.dataset.sigIndex);
      if(!sheet)return;selected.value=target.dataset.sigSheet;
      if(field==='header'){headers(sheet);return;}
      if(field==='reserve'||field==='floor'){
        var duties=field==='reserve'?sheet.model.reserveTeachers:sheet.model.floorMonitors;
        editName(sheet,duties[index],'name','key',duties);return;
      }
      var special=field.indexOf('special')===0, rows=special?sheet.model.specialRows:sheet.model.rows, row=rows[index];
      if(!row)return;
      if(/^[a-z]+[12]$/.test(field)){var position=field.slice(-1);editName(sheet,row,'inv'+position+'Name','inv'+position+'Key');}
      else committee(sheet,rows,row,special);
    });
    doc.addEventListener('keydown',function(event){if(event.key==='Escape')panel.hidden=true;});
    render(null,true);
    return {dates:function(){return Array.from(new Set(sheets.map(function(sheet){return sheet.date;}).filter(dateParts))).sort();},
      beforeDownload:function(){panel.hidden=true; if(doc.activeElement)doc.activeElement.blur();return printable.children.length>0;}};
  }

  function officialDocumentTitle(kind) {
    return ({
      timetable: 'جداول الاختبارات لجميع اللجان',
      matrix: 'كشف توزيع المراقبين ومراقب الدور',
      signature: 'كشف المراقبة اليومي',
      hours: 'كشف رصد ساعات المراقبة الفعلية',
      comprehensive: 'الكشف الشامل للجان والمراقبين (9–12)',
      summary: 'ملخص جدول الاختبارات واللجان',
      release: 'كشف تفريغ المواد للتصحيح'
    })[kind] || 'مستند الاختبارات';
  }

  function previewOfficial(kind) {
    if (previewBuilding) return false;
    previewBuilding = true;
    try {
      return withPrintDataSnapshot(function () { return previewOfficialFromSnapshot(kind); });
    } finally { previewBuilding = false; }
  }

  function officialReportHtmlForKind(kind, dates) {
    if (kind === 'timetable') return timetableHtml(dates);
    if (kind === 'matrix') return matrixHtml(dates);
    if (kind === 'hours') return hoursHtml(dates);
    if (kind === 'summary') return summaryHtml(dates);
    if (kind === 'signature') return signatureHtml(dates);
    if (kind === 'comprehensive') return comprehensiveReportHtml(dates);
    if (kind === 'release') return releaseHtml(dates);
    return '';
  }

  function previewOfficialFromSnapshot(kind) {
    return previewOfficialPopupFromSnapshot(kind);
  }

  function previewOfficialPopupFromSnapshot(kind, snapshotDates, snapshotHtml, autoDownload) {
    var dates = Array.isArray(snapshotDates) && snapshotDates.length
      ? snapshotDates.slice() : printDatesFromControls();
    if (!dates.length) { notify('لا توجد أيام اختبارات فعلية ضمن نطاق الطباعة المحدد.'); return false; }
    var access = accessGate(kind);
    if (!access.ok) { notify(access.message); return false; }
    if (kind === 'matrix' && !checkMatrixGate(activeRecords(dates))) return false;
    if (kind === 'signature' && !canPrintSignatureDates(dates)) return false;
    if (kind === 'comprehensive' && !canPrintSignatureDates(dates)) return false;
    // The home card deliberately opens viewer mode even for managers. Its print-only
    // draft is safe for an already authorized manager; never grant it to view-only accounts.
    var signatureDraft = kind === 'signature' && !autoDownload && !snapshotHtml &&
      typeof examCloudAccess !== 'undefined' && examCloudAccess && examCloudAccess.canManage === true
      ? signaturePreviewDraft(dates) : null;
    // Render an editable draft once; the old path rendered the complete read-only
    // report and then rebuilt it twice. Avoid excessive work before the popup on phones.
    var html = typeof snapshotHtml === 'string' && snapshotHtml.trim()
      ? snapshotHtml : signatureDraft ? signatureDraftHtml(signatureDraft.sheets) : officialReportHtmlForKind(kind, dates);
    if (!html || !String(html).trim()) {
      notify('لا توجد سجلات فعلية مناسبة لهذا المستند في نطاق التاريخ المحدد.');
      return false;
    }
    var popup = null;
    try { popup = root.open('', '_blank'); } catch (_) {}
    if (!popup) {
      notify('منع المتصفح فتح صفحة المعاينة المنبثقة. اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.','error');
      return false;
    }
    var landscape = paperIsLandscape(kind);
    var pageWidth = landscape ? '297mm' : '210mm';
    var pageHeight = landscape ? '210mm' : '297mm';
    var pageWidthPx = landscape ? 1122 : 794;
    var pageHeightPx = landscape ? 794 : 1122;
    var margin = pageMarginFor(kind);
    var title = officialDocumentTitle(kind);
    var pdfEngineUrl = new URL('./assets/vendor/html2pdf.bundle.min.js?v=20261225-local-pdf-1', document.baseURI).href;
    var pageRules = kind === 'matrix'
      ? '@page{size:297mm 210mm;margin:4.5mm;}'
      : '@page{size:A4 '+(landscape?'landscape':'portrait')+';margin:'+margin+';}';
    var screenRules = '@media screen{html,body{margin:0!important;padding:0!important;background:#e2e8f0!important;min-height:100%!important;}html{overflow-x:hidden!important;width:100%!important;}body.exam-official-print-mode{overflow-x:clip!important;padding:0 12px 20px!important;box-sizing:border-box!important;width:100%!important;min-width:0!important;}#official-preview-toolbar{position:sticky;z-index:99999;top:0;display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:center;padding:8px;background:#0b192c;color:#fff;font:700 14px Arial,sans-serif;box-shadow:0 2px 8px #0003;width:100%;max-width:100%;min-width:0;box-sizing:border-box;max-height:45vh;overflow-y:auto;overflow-x:hidden;}#official-preview-toolbar strong{flex:1 1 100%;min-width:0;text-align:center;overflow-wrap:anywhere;}#official-preview-toolbar button{border:1px solid #cbd5e1;border-radius:9px;padding:8px 12px;background:#fff;color:#111827;font-weight:800;min-height:40px;max-width:100%;white-space:normal;}#official-preview-toolbar .close{background:#334155;color:#fff;}#'+ROOT_ID+'{display:block!important;width:'+pageWidth+'!important;min-height:'+pageHeight+'!important;max-width:none!important;background:#fff!important;box-shadow:0 2px 16px #0002!important;}}@media print{#official-preview-toolbar{display:none!important}html,body{background:#fff!important;padding:0!important;margin:0!important;}}';
    var source = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base href="'+esc(new URL('.', document.baseURI).href)+'"><title>'+esc(title)+'</title><style>'+pageRules+printCss()+screenRules+'</style></head><body class="exam-official-print-mode"><div id="official-preview-toolbar" role="toolbar" aria-label="أدوات المعاينة"><strong>'+esc(title)+' | '+esc(printDateRangeLabel(dates))+'</strong><button type="button" id="official-preview-download">تنزيل PDF</button><button type="button" class="close" id="official-preview-close">إغلاق</button></div><main id="'+ROOT_ID+'" class="official-print-root" dir="rtl">'+html+'</main></body></html>';
    try {
      popup.document.open();
      popup.document.write(source);
      popup.document.close();
      var popupRoot = popup.document.getElementById(ROOT_ID);
      var pdfEngineLoadError = false;
      var pdfEngineLoadDiagnostic = {
        src:pdfEngineUrl,startedAt:Date.now(),loaded:false,failed:false,
        engineType:'pending',popupClosed:false,
        rootConnected:!!(popupRoot && popupRoot.isConnected),
        loadMode:'fetch-in-opener-inject-in-popup'
      };
      // WebViews may leave external @font-face requests in "loading" without
      // ever issuing the font request from a popup/clone document. Fetch the
      // exact bundled WOFF2 files from the opener, then inline those same bytes
      // into the popup's existing @font-face rules. Family, weights, unicode
      // ranges and all report CSS remain unchanged.
      var pdfFontPreparationError = null;
      var pdfFontPreparationDiagnostic = {
        status:'loading',startedAt:Date.now(),sourceCount:0,loadedCount:0,
        loadedBytes:0,ready:false
      };
      var pdfFontPreparationPromise = (function () {
        try {
          if (typeof root.fetch !== 'function') throw new Error('واجهة fetch غير متاحة لتحميل خطوط التقرير.');
          var styleElement = popup.document.querySelector('head style');
          if (!styleElement) throw new Error('تعذر العثور على تنسيق التقرير لتحضير الخطوط المحلية.');
          var originalCss = String(styleElement.textContent || '');
          var fontUrls = [], seenFontUrls = Object.create(null);
          var fontPattern = /url\((['"]?)([^'")]+\.woff2(?:\?[^'")]*)?)\1\)/gi;
          var fontMatch;
          while ((fontMatch = fontPattern.exec(originalCss))) {
            var fontUrl = new URL(fontMatch[2],document.baseURI).href;
            if (fontUrl.indexOf('/assets/fonts/noto-sans-arabic/') < 0 || seenFontUrls[fontUrl]) continue;
            seenFontUrls[fontUrl] = true;
            fontUrls.push(fontUrl);
          }
          pdfFontPreparationDiagnostic.sourceCount = fontUrls.length;
          if (!fontUrls.length) throw new Error('لم يتم العثور على ملفات Noto Sans Arabic المحلية داخل تنسيق التقرير.');
          function bufferToBase64(buffer) {
            var bytes = new Uint8Array(buffer), chunks = [];
            for (var offset = 0; offset < bytes.length; offset += 0x8000) {
              chunks.push(String.fromCharCode.apply(null,Array.prototype.slice.call(bytes,offset,Math.min(offset + 0x8000,bytes.length))));
            }
            return root.btoa(chunks.join(''));
          }
          return Promise.all(fontUrls.map(function (url) {
            return root.fetch(url,{credentials:'same-origin',cache:'force-cache'}).then(function (response) {
              if (!response.ok) throw new Error('تعذر تحميل خط التقرير المحلي (HTTP ' + response.status + '): ' + url);
              return response.arrayBuffer();
            }).then(function (buffer) {
              if (!buffer || !buffer.byteLength) throw new Error('ملف خط التقرير المحلي فارغ: ' + url);
              return {url:url,dataUrl:'data:font/woff2;base64,' + bufferToBase64(buffer),bytes:buffer.byteLength};
            });
          })).then(function (loadedFonts) {
            if (popup.closed) throw new Error('أُغلقت نافذة المعاينة أثناء تحميل خطوط التقرير.');
            var inlineCss = originalCss;
            loadedFonts.forEach(function (font) {
              inlineCss = inlineCss.split(font.url).join(font.dataUrl);
              pdfFontPreparationDiagnostic.loadedBytes += font.bytes;
            });
            styleElement.textContent = inlineCss;
            pdfFontPreparationDiagnostic.loadedCount = loadedFonts.length;
            pdfFontPreparationDiagnostic.inlined = true;
            // Force both Arabic and Latin unicode-range faces at every weight
            // to load before html2canvas clones this document.
            var loadPromises = [];
            [500,600,700,800].forEach(function (weight) {
              loadPromises.push(popup.document.fonts.load(weight + ' 12px "Noto Sans Arabic"','العربية ١٢٣'));
              loadPromises.push(popup.document.fonts.load(weight + ' 12px "Noto Sans Arabic"','ABC 123'));
            });
            return Promise.all(loadPromises).then(function (loadedFaces) {
              var loadedFaceCount = loadedFaces.reduce(function (total,faces) {
                return total + (Array.isArray(faces) ? faces.length : 0);
              },0);
              pdfFontPreparationDiagnostic.loadedFaceCount = loadedFaceCount;
              if (loadedFaceCount < 8) throw new Error('لم يتم تحميل كل أوزان وخطوط Noto Sans Arabic المطلوبة.');
              // The document-wide ready promise can remain pending even after
              // all required report faces have loaded in a mobile popup.
              var faceSet = popup.document.fonts;
              var requiredFaces = Array.from(faceSet).filter(function (face) {
                return String(face.family || '').replace(/['"]/g,'') === 'Noto Sans Arabic';
              });
              if (requiredFaces.length < 8 || requiredFaces.some(function (face) { return face.status !== 'loaded'; })) {
                throw new Error('لم تكتمل جاهزية خطوط التقرير داخل نافذة المعاينة.');
              }
              pdfFontPreparationDiagnostic.fontSetStatus = String(faceSet.status || 'unknown');
              pdfFontPreparationDiagnostic.fontFaceCount = Number(faceSet.size || 0);
              pdfFontPreparationDiagnostic.requiredFacesReady = true;
              if (kind === 'hours') {
                var hoursPagination = paginateHoursPreview(popupRoot,popup,pageHeightPx,8);
                pdfFontPreparationDiagnostic.hoursPagination = hoursPagination;
                if (!hoursPagination || hoursPagination.ready !== true) {
                  throw new Error('تعذر توزيع صفوف كشف ساعات المراقبة على صفحات كاملة مع تكرار عناوين الجدول. ' +
                    String(hoursPagination && hoursPagination.reason || 'تعذر قياس ارتفاع الصفحات.'));
                }
              }
              pdfFontPreparationDiagnostic.status = 'ready';
              pdfFontPreparationDiagnostic.ready = true;
              pdfFontPreparationDiagnostic.readyAt = Date.now();
              try { fitPopupPreview(); } catch (_) {}
              return pdfFontPreparationDiagnostic;
            });
          });
        } catch (fontSetupError) {
          return Promise.reject(fontSetupError);
        }
      })();
      popup.__examPdfFontPreparation = pdfFontPreparationPromise;
      pdfFontPreparationPromise.catch(function (fontError) {
        pdfFontPreparationError = String(fontError && fontError.message || fontError);
        pdfFontPreparationDiagnostic.status = 'failed';
        pdfFontPreparationDiagnostic.error = pdfFontPreparationError;
        pdfFontPreparationDiagnostic.failedAt = Date.now();
      });
      root.__examPrintCenterDiagnostics = root.__examPrintCenterDiagnostics || {};
      root.__examPrintCenterDiagnostics.lastPdfEngineLoad = pdfEngineLoadDiagnostic;
      root.__examPrintCenterDiagnostics.lastPdfFontPreparation = pdfFontPreparationDiagnostic;

      // The blank popup's parser does not reliably start external scripts in
      // every embedded browser, even though the script element is present.
      // Fetch the already-served, same-origin vendor asset from the opener,
      // then execute its source inside the preview window so html2pdf and the
      // report element have exactly the same document/window realm.
      try {
        if (typeof root.fetch !== 'function') throw new Error('واجهة fetch غير متاحة في صفحة الكنترول.');
        pdfEngineLoadDiagnostic.fetchStarted = true;
        pdfEngineLoadDiagnostic.fetchStartedAt = Date.now();
        root.fetch(pdfEngineUrl,{credentials:'same-origin',cache:'force-cache'}).then(function(response) {
          pdfEngineLoadDiagnostic.responseStatus = response.status;
          if (!response.ok) throw new Error('تعذر تحميل محرك PDF: HTTP ' + response.status);
          return response.text();
        }).then(function(scriptSource) {
          if (popup.closed) throw new Error('أُغلقت نافذة المعاينة قبل تحميل محرك PDF.');
          if (!scriptSource || !scriptSource.includes('html2pdf')) {
            throw new Error('استجابة محرك PDF فارغة أو غير صالحة.');
          }
          pdfEngineLoadDiagnostic.sourceLength = scriptSource.length;
          var pdfEngineScript = popup.document.createElement('script');
          pdfEngineScript.id = 'official-pdf-engine-injected';
          pdfEngineScript.textContent = scriptSource;
          popup.document.head.appendChild(pdfEngineScript);
          pdfEngineLoadDiagnostic.engineType = typeof popup.html2pdf;
          pdfEngineLoadDiagnostic.loaded = typeof popup.html2pdf === 'function';
          pdfEngineLoadDiagnostic.loadedAt = Date.now();
          if (!pdfEngineLoadDiagnostic.loaded) {
            throw new Error('تم إدراج ملف المحرك لكن لم تُنشأ الدالة html2pdf داخل نافذة المعاينة.');
          }
        }).catch(function(error) {
          pdfEngineLoadError = true;
          pdfEngineLoadDiagnostic.failed = true;
          pdfEngineLoadDiagnostic.error = String(error && error.message || error);
          pdfEngineLoadDiagnostic.failedAt = Date.now();
        });
      } catch (loadError) {
        pdfEngineLoadError = true;
        pdfEngineLoadDiagnostic.failed = true;
        pdfEngineLoadDiagnostic.error = String(loadError && loadError.message || loadError);
        pdfEngineLoadDiagnostic.failedAt = Date.now();
      }
      function fitPopupPreview() {
        if (!popupRoot || popup.closed) return;
        // A blank popup in some mobile WebViews reports a desktop-sized layout viewport
      // even when its opener is correctly constrained to the device width. Use the
      // narrower real app viewport so the A4 page and its editable fields stay tappable.
      var viewportWidths = [
        root.visualViewport && root.visualViewport.width,
        popup.visualViewport && popup.visualViewport.width,
        root.document && root.document.documentElement && root.document.documentElement.clientWidth,
        popup.document && popup.document.documentElement && popup.document.documentElement.clientWidth,
        root.innerWidth,popup.innerWidth
      ].map(Number).filter(function (width) { return Number.isFinite(width) && width > 0; });
      var screenWidth = viewportWidths.length ? Math.min.apply(null,viewportWidths) : pageWidthPx;
      var availableWidth = Math.max(240, screenWidth - 24);
        var scale = Math.min(1, availableWidth / pageWidthPx);
        var horizontalOffset = Math.max(0, (availableWidth - pageWidthPx * scale) / 2);
        popupRoot.style.setProperty('transform-origin','top left','important');
        popupRoot.style.setProperty('margin-left','0','important');
        popupRoot.style.setProperty('margin-right','0','important');
        // RTL block layout can place an oversized A4 page to the left of the
        // mobile viewport even after scaling. Measure its actual transformed
        // edge, then compensate with a viewport-space translation.
        popupRoot.style.setProperty('transform','scale(' + scale + ')','important');
        var scaledLeft = popupRoot.getBoundingClientRect().left;
        var horizontalCorrection = horizontalOffset - scaledLeft;
        popupRoot.style.setProperty('transform','translateX(' + horizontalCorrection + 'px) scale(' + scale + ')','important');
        var contentHeight = Math.max(pageHeightPx, Number(popupRoot.scrollHeight || pageHeightPx));
        popupRoot.style.setProperty('margin-bottom',(-contentHeight * (1 - scale)) + 'px','important');
      }
      fitPopupPreview();
      var signatureEditor = signatureDraft && signatureDraft.sheets.length
        ? installSignatureEditor(popup,popupRoot,signatureDraft,fitPopupPreview) : null;
      try { popup.addEventListener('resize',fitPopupPreview); } catch (_) {}
      var closeButton = popup.document.getElementById('official-preview-close');
      var downloadButton = popup.document.getElementById('official-preview-download');
      if (closeButton) closeButton.addEventListener('click',function(){ try { popup.close(); } catch (_) {} });
      function startPopupPdfDownload(autoClose, lockAlreadyHeld) {
        if (signatureEditor && !signatureEditor.beforeDownload()) { notify('أضف لجنة أو اسمًا قبل التصدير.','error'); return false; }
        if (!lockAlreadyHeld) {
          if (printing) {
            notify('يجري حالياً تجهيز مستند PDF آخر. انتظر اكتماله ثم أعد المحاولة.');
            return false;
          }
          printing = true;
        }
        if (downloadButton) {
          downloadButton.disabled = true;
          downloadButton.textContent = 'جارٍ إنشاء PDF…';
        }
        var attempts = 0;
        function waitForPdfEngine() {
          pdfEngineLoadDiagnostic.popupClosed = !!popup.closed;
          pdfEngineLoadDiagnostic.engineType = popup.closed ? 'closed' : typeof popup.html2pdf;
          pdfEngineLoadDiagnostic.rootConnected = !!(popupRoot && popupRoot.isConnected);
          pdfEngineLoadDiagnostic.documentReadyState = popup.closed ? 'closed' : popup.document.readyState;
          pdfEngineLoadDiagnostic.baseURI = popup.closed ? '' : String(popup.document.baseURI || '');
          var injectedPdfScript = popup.closed ? null : popup.document.getElementById('official-pdf-engine-injected');
          pdfEngineLoadDiagnostic.injectedScriptPresent = !!injectedPdfScript;
          pdfEngineLoadDiagnostic.scriptTextLength = injectedPdfScript
            ? String(injectedPdfScript.textContent || '').length : 0;
          if (popup.closed) {
            printing = false;
            root.__examPrintCenterDiagnostics.lastPdfError = {
              kind:kind,reason:'preview-popup-closed-before-engine-ready',
              engineLoad:pdfEngineLoadDiagnostic,at:Date.now()
            };
            notify('أُغلقت نافذة تجهيز التقرير قبل اكتمال ملف PDF. أعد المحاولة.','error');
            return;
          }
          if (typeof popup.html2pdf === 'function' && popupRoot && popupRoot.isConnected &&
              pdfFontPreparationDiagnostic.ready === true) {
            pdfEngineLoadDiagnostic.ready = true;
            pdfEngineLoadDiagnostic.readyAt = Date.now();
            root.__examPrintCenterDiagnostics.lastPdfFontPreparation = pdfFontPreparationDiagnostic;
            downloadOfficialPdfInPopup(popup,kind,signatureEditor ? signatureEditor.dates() : dates,!!autoClose,downloadButton);
            return;
          }
          if (pdfEngineLoadError || pdfFontPreparationError || ++attempts > 300) {
            printing = false;
            root.__examPrintCenterDiagnostics.lastPdfError = {
              kind:kind,
              reason:pdfEngineLoadError ? 'pdf-engine-script-load-error' :
                (pdfFontPreparationError ? 'pdf-font-preparation-error' : 'pdf-engine-or-fonts-not-ready'),
              fontPreparation:pdfFontPreparationDiagnostic,
              engineLoad:pdfEngineLoadDiagnostic,at:Date.now()
            };
            if (downloadButton) {
              downloadButton.disabled = false;
              downloadButton.textContent = 'إعادة المحاولة';
            }
            notify(pdfFontPreparationError
              ? 'تعذر تحميل خطوط التقرير الأصلية. بقيت المعاينة متاحة، ولم يتم إنشاء PDF بتنسيق بديل. ' + pdfFontPreparationError
              : 'تعذر تحميل محرك PDF داخل نافذة التقرير. بقيت المعاينة متاحة ويمكن إعادة المحاولة بعد التحقق من الاتصال.','error');
            return;
          }
          root.setTimeout(waitForPdfEngine,100);
        }
        waitForPdfEngine();
        return true;
      }
      if (downloadButton) downloadButton.addEventListener('click',function(){
        startPopupPdfDownload(false,false);
      });      try { popup.focus(); } catch (_) {}
      root.__examPrintCenterLastPreview = {
        kind:kind, mode:'independent-popup', at:Date.now(), title:title,
        pdfEngineContext:'same-visible-preview-document'
      };
      if (autoDownload) startPopupPdfDownload(true,true);
      return true;
    } catch (error) {
      try { popup.close(); } catch (_) {}
      notify('تعذر تجهيز صفحة المعاينة: '+val(error && error.message || error),'error');
      return false;
    }
  }
  function officialPdfFilename(kind, dates) {
    var label = dates.length === 1 ? displayDate(dates[0]).split('/').join('-') :
      displayDate(dates[0]).split('/').join('-') + '_إلى_' +
      displayDate(dates[dates.length - 1]).split('/').join('-');
    return officialDocumentTitle(kind).replace(/[/:*?"<>|]/g,'-') + '_' + label + '.pdf';
  }

  function downloadOfficialPdfInPopup(popup, kind, dates, autoClose, downloadButton) {
    var doc = null, printableRoot = null, engine = null;
    try {
      doc = popup && popup.document;
      printableRoot = doc && doc.getElementById(ROOT_ID);
      engine = popup && popup.html2pdf;
    } catch (_) {}
    if (!doc || popup.closed || !printableRoot || !printableRoot.children.length || typeof engine !== 'function') {
      printing = false;
      notify('تعذر الوصول إلى مستند المعاينة أو محرك PDF. لم يتم تنزيل ملف فارغ.','error');
      if (downloadButton) {
        downloadButton.disabled = false;
        downloadButton.textContent = 'تنزيل PDF';
      }
      return false;
    }

    // html2pdf sizes its clone container to the PDF page width minus its own margin.
    // The preview root is already a full A4 sheet, so put the intended page inset
    // inside that root and let html2pdf use the full A4 container. This preserves
    // the report layout while preventing the clone container from cropping RTL edges.
    var pdfPageInsetMm = kind === 'matrix' ? 4.5 : (kind === 'hours' ? 8 : (kind === 'comprehensive' ? 10 : 0));
    var styleProperties = ['transform','transform-origin','margin-left','margin-right','margin-bottom','padding','box-sizing','min-height'];
    var previousStyles = {}, stylesRestored = false;
    styleProperties.forEach(function (property) {
      previousStyles[property] = {
        value:printableRoot.style.getPropertyValue(property),
        priority:printableRoot.style.getPropertyPriority(property)
      };
    });
    function restorePreviewStyles() {
      if (stylesRestored) return;
      stylesRestored = true;
      styleProperties.forEach(function (property) {
        var previous = previousStyles[property];
        try {
          if (previous && previous.value) printableRoot.style.setProperty(property,previous.value,previous.priority);
          else printableRoot.style.removeProperty(property);
        } catch (_) {}
      });
    }
    if (pdfPageInsetMm > 0) {
      printableRoot.style.setProperty('box-sizing','border-box','important');
      printableRoot.style.setProperty('padding','0 ' + pdfPageInsetMm + 'mm','important');
    }
    printableRoot.style.setProperty('transform','none','important');
    printableRoot.style.setProperty('transform-origin','top right','important');
    printableRoot.style.setProperty('margin-left','0','important');
    printableRoot.style.setProperty('margin-right','0','important');
    printableRoot.style.setProperty('margin-bottom','0','important');

    // Preview's viewport-sized root must not extend the PDF canvas beyond
    // the actual report pages (especially short comprehensive support sheets).
    // Signature sheets also need >=281.5mm inside A4.
    if (kind === 'signature' || kind === 'comprehensive') printableRoot.style.setProperty('min-height','0','important');
    var audit = {
      kind:kind,
      engineContext:'standalone-preview-popup',
      canvasCount:0,
      sampledPixels:0,
      nonWhiteSamples:0,
      greenSamples:0,
      canvasWidth:0,
      canvasHeight:0,
      renderScale:(kind === 'comprehensive' || kind === 'signature' || kind === 'matrix') ? 1.1 : 1.6,
      fontsReady:'pending',
      workerType:'',
      workerStages:[],
      currentWorkerStage:'not-started'
    };
    try {
      popup.__examPrintCenterCanvasAudit = audit;
      var Canvas = popup.HTMLCanvasElement;
      if (!Canvas || !Canvas.prototype) throw new Error('واجهة Canvas غير متاحة في نافذة المعاينة.');
      var prototype = Canvas.prototype;
      if (!prototype.__examPdfCanvasAuditInstalled) {
        var nativeToDataURL = prototype.toDataURL;
        Object.defineProperty(prototype,'__examPdfCanvasAuditInstalled',{value:true});
        prototype.toDataURL = function () {
          var activeAudit = popup.__examPrintCenterCanvasAudit;
          if (activeAudit && this.width > 0 && this.height > 0) {
            try {
              var context = this.getContext('2d',{willReadFrequently:true});
              if (context) {
                var rowCount = Math.min(160,Math.max(16,this.height));
                activeAudit.canvasCount++;
                activeAudit.canvasWidth = Math.max(activeAudit.canvasWidth,this.width);
                activeAudit.canvasHeight = Math.max(activeAudit.canvasHeight,this.height);
                for (var rowIndex = 0; rowIndex < rowCount; rowIndex++) {
                  var y = Math.min(this.height - 1,Math.floor((rowIndex + 0.5) * this.height / rowCount));
                  var pixels = context.getImageData(0,y,this.width,1).data;
                  for (var x = 0; x < this.width; x += 4) {
                    var offset = x * 4;
                    var red = pixels[offset], green = pixels[offset + 1], blue = pixels[offset + 2];
                    if (pixels[offset + 3] > 240) {
                      activeAudit.sampledPixels++;
                      if (red < 245 || green < 245 || blue < 245) activeAudit.nonWhiteSamples++;
                      if (Math.abs(red - 220) <= 3 && Math.abs(green - 252) <= 3 &&
                          Math.abs(blue - 231) <= 3) activeAudit.greenSamples++;
                    }
                  }
                }
              }
            } catch (auditError) {
              activeAudit.auditError = String(auditError && auditError.message || auditError);
            }
          }
          return nativeToDataURL.apply(this,arguments);
        };
      }
    } catch (auditSetupError) {
      audit.auditSetupError = String(auditSetupError && auditSetupError.message || auditSetupError);
    }

    var landscape = paperIsLandscape(kind);
    // Keep the original vertical margins on every PDF page. Only the horizontal
    // margins move into the root's left/right padding, so html2pdf's clone is 297mm
    // wide and cannot crop the outer RTL columns or change vertical page breaks.
    var margin = kind === 'matrix' ? [4.5,0,4.5,0] :
      (kind === 'hours' ? [8,0,8,0] : (kind === 'signature' ? [7,10,7,10] : (kind === 'comprehensive' ? [10,0,10,0] : 10)));
    var options;
    try {
      // Recreate every option, including any margin array, inside the popup's
      // own JavaScript realm. html2pdf and its DOM target now share one window.
      options = popup.JSON.parse(JSON.stringify({
        margin:margin,
        filename:officialPdfFilename(kind,dates),
        image:{type:'jpeg',quality:0.96},
        html2canvas:{
          // Matrix, signature, and comprehensive reports contain large,
          // multi-page tables. Keep the CSS/page geometry unchanged while
          // rendering those dense documents at the same safe raster scale.
          scale:(kind === 'comprehensive' || kind === 'signature' || kind === 'matrix') ? 1.1 : 1.6,
          useCORS:true,allowTaint:false,backgroundColor:'#ffffff',
          logging:false,windowWidth:landscape ? 1122 : 794,scrollX:0,scrollY:0
        },
        jsPDF:{unit:'mm',format:'a4',orientation:landscape?'landscape':'portrait'},
        pagebreak:{mode:['css','legacy']}
      }));
    } catch (optionsError) {
      printing = false;
      restorePreviewStyles();
      notify('تعذر إعداد خيارات PDF: ' + val(optionsError && optionsError.message || optionsError),'error');
      return false;
    }

    var capture = {
      kind:kind,
      engineContext:'standalone-preview-popup',
      sameDocument:printableRoot.ownerDocument === doc,
      htmlLength:String(printableRoot.outerHTML || '').length,
      textLength:String(printableRoot.textContent || '').trim().length,
      rootWidth:Math.max(printableRoot.scrollWidth || 0,printableRoot.clientWidth || 0),
      rootHeight:Math.max(printableRoot.scrollHeight || 0,printableRoot.clientHeight || 0),
      pdfFit:pdfPageInsetMm > 0 ? (function () {
        var rootStyle = popup.getComputedStyle(printableRoot);
        var rootRect = printableRoot.getBoundingClientRect();
        var paddingLeft = parseFloat(rootStyle.paddingLeft) || 0;
        var paddingRight = parseFloat(rootStyle.paddingRight) || 0;
        var contentBounds = {left:rootRect.left + paddingLeft,right:rootRect.right - paddingRight};
        var reportPage = printableRoot.querySelector(kind === 'matrix' ? '.om-reference-page' : (kind === 'comprehensive' ? '.cr-page' : '.oh-hours-document'));
        var reportTable = reportPage && reportPage.querySelector(kind === 'matrix' ? '.om-reference-table' : (kind === 'comprehensive' ? '.cr-table' : '.oh-table'));
        var edgeElement = reportPage && reportPage.querySelector(kind === 'matrix'
          ? '.om-ref-header-left' : (kind === 'comprehensive' ? '.cr-table thead th:last-child' : '.oh-total-head'));
        var floorHeader = reportPage && reportPage.querySelector('.om-reference-table thead .om-floor-head');
        function isInside(element, bounds) {
          if (!element || !bounds) return false;
          var rect = element.getBoundingClientRect();
          return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
        }
        function overflowsX(element) {
          return !!element && Number(element.scrollWidth || 0) > Number(element.clientWidth || 0) + 1;
        }
        var pageRect = reportPage ? reportPage.getBoundingClientRect() : null;
        return {
          strategy:'full-a4-container-with-original-inset-inside-root',
          engineMarginsMm:Array.isArray(options.margin) ? Array.prototype.slice.call(options.margin) : [Number(options.margin)||0,Number(options.margin)||0,Number(options.margin)||0,Number(options.margin)||0],
          engineHorizontalMarginsMm:Array.isArray(options.margin)
            ? [Number(options.margin[1])||0,Number(options.margin[3])||0] : [Number(options.margin)||0,Number(options.margin)||0],
          engineVerticalMarginsMm:Array.isArray(options.margin)
            ? [Number(options.margin[0])||0,Number(options.margin[2])||0] : [Number(options.margin)||0,Number(options.margin)||0],
          insetMm:pdfPageInsetMm,
          rootWidthMm:rootRect.width * 25.4 / 96,
          rootContentWidthMm:(rootRect.width - paddingLeft - paddingRight) * 25.4 / 96,
          reportPageOverflowX:overflowsX(reportPage),
          reportTableOverflowX:overflowsX(reportTable),
          matrixFloorHeaderWithinPage:kind === 'matrix' ? isInside(floorHeader,pageRect) : null,
          matrixTermHeaderWithinPage:kind === 'matrix' ? isInside(edgeElement,pageRect) : null,
          hoursTotalHeaderWithinPage:kind === 'hours' ? isInside(edgeElement,pageRect) : null,
          hoursTotalHeaderWithinRootContent:kind === 'hours' ? isInside(edgeElement,contentBounds) : null,
          comprehensiveEdgeHeaderWithinRootContent:kind === 'comprehensive' ? isInside(edgeElement,contentBounds) : null
        };
      })() : null,
      pageCount:printableRoot.querySelectorAll('.op-page,.om-page,.os-page,.oh-page,.summary-page,.release-page,.cr-page').length,
      elementCount:printableRoot.querySelectorAll('*').length,
      tableCount:printableRoot.querySelectorAll('table').length,
      tableRowCount:printableRoot.querySelectorAll('tr').length,
      tableCellCount:printableRoot.querySelectorAll('td,th').length,
      computedDisplay:popup.getComputedStyle(printableRoot).display,
      computedVisibility:popup.getComputedStyle(printableRoot).visibility,
      marginArrayRealmMatches:!Array.isArray(options.margin) || options.margin.constructor === popup.Array,
      marginValues:Array.isArray(options.margin) ? Array.prototype.slice.call(options.margin) : options.margin,
      matrixSnapshot:kind === 'matrix' ? (function () {
        var firstPage = printableRoot.querySelector('.om-page');
        var text = String(printableRoot.textContent || '');
        return {
          pages:printableRoot.querySelectorAll('.om-page').length,
          dateHeaders:firstPage
            ? Array.prototype.slice.call(firstPage.querySelectorAll('thead .day-head')).map(function (header) {
                return String(header.textContent || '').trim();
              })
            : [],
          hasGrade12:text.includes('الصفوف: 9 - 10 - 11 - 12'),
          hasReportTitle:text.includes('كشف توزيع المراقبين'),
          referenceRows:firstPage ? firstPage.querySelectorAll('.om-reference-table tbody tr').length : 0
        };
      })() : null,
      hoursPagination:kind === 'hours' ? (function () {
        var pages = Array.prototype.slice.call(printableRoot.querySelectorAll('.oh-hours-document'));
        var teacherNames = [];
        pages.forEach(function(page) {
          Array.prototype.forEach.call(page.querySelectorAll('.oh-teacher-name'),function(node) {
            teacherNames.push(String(node.textContent || '').trim());
          });
        });
        return {
          pageCount:pages.length,
          rowCount:teacherNames.length,
          uniqueTeacherNamesCount:(new Set(teacherNames)).size,
          rowCounts:pages.map(function(page) { return page.querySelectorAll('.oh-table tbody tr').length; }),
          headerRowCounts:pages.map(function(page) {
            var head = page.querySelector('.oh-table thead');
            return head ? head.querySelectorAll('tr').length : 0;
          }),
          officialHeaderCounts:pages.map(function(page) { return page.querySelectorAll('.official-header').length; }),
          kpiCounts:pages.map(function(page) { return page.querySelectorAll('.oh-kpis').length; }),
          legendCounts:pages.map(function(page) { return page.querySelectorAll('.oh-report-legend').length; }),
          pageHeightsMm:pages.map(function(page) {
            return Number((page.getBoundingClientRect().height * 25.4 / 96).toFixed(2));
          })
        };
      })() : null
    };
    root.__examPrintCenterDiagnostics = root.__examPrintCenterDiagnostics || {};
    root.__examPrintCenterDiagnostics.lastPdfFrameCapture = capture;

    var fontSet = doc.fonts || null;
    var explicitFontPreparation = popup && popup.__examPdfFontPreparation;
    var fontPromise = explicitFontPreparation
      ? Promise.resolve(explicitFontPreparation).then(function () { return fontSet && fontSet.ready ? fontSet.ready : null; })
      : (fontSet && fontSet.ready ? fontSet.ready : Promise.resolve());
    audit.fontSetStatus = fontSet ? String(fontSet.status || 'unknown') : 'unavailable';
    audit.fontFaceCount = fontSet ? Number(fontSet.size || 0) : 0;
    // WebViews can leave FontFaceSet.ready pending indefinitely for an unused
    // local font face. The report CSS already defines its exact fallback stack
    // and font-display:swap, so do not block PDF generation forever. Wait up to
    // 10 seconds for local fonts, then render with the CSS-selected fallback.
    var boundedFontPromise = new Promise(function (resolve) {
      var finished = false;
      var fontTimer = root.setTimeout(function () {
        if (finished) return;
        finished = true;
        audit.fontsReady = 'timeout-fallback';
        audit.fontWaitTimedOut = true;
        audit.fontsReadyAt = Date.now();
        if (fontSet) {
          audit.fontSetStatus = String(fontSet.status || 'unknown');
          try {
            audit.pendingFontFaces = Array.from(fontSet).filter(function (face) {
              return face && face.status !== 'loaded';
            }).map(function (face) {
              return {family:String(face.family || ''),weight:String(face.weight || ''),
                style:String(face.style || ''),status:String(face.status || '')};
            }).slice(0,12);
          } catch (_) {}
        }
        resolve();
      },10000);
      Promise.resolve(fontPromise).then(function () {
        if (finished) return;
        finished = true;
        root.clearTimeout(fontTimer);
        audit.fontsReady = 'resolved';
        audit.fontsReadyAt = Date.now();
        if (fontSet) audit.fontSetStatus = String(fontSet.status || 'unknown');
        resolve();
      },function (fontError) {
        if (finished) return;
        finished = true;
        root.clearTimeout(fontTimer);
        audit.fontsReady = 'rejected';
        audit.fontError = String(fontError && fontError.message || fontError);
        audit.fontsReadyAt = Date.now();
        if (fontSet) audit.fontSetStatus = String(fontSet.status || 'unknown');
        resolve();
      });
    });
    var settled = false;
    var timeoutTimer = root.setTimeout(function () {
      if (settled) return;
      settled = true;
      printing = false;
      restorePreviewStyles();
      root.__examPrintCenterDiagnostics.lastPdfError = {
        kind:kind,message:'PDF render timed out in the standalone preview document.',
        at:Date.now(),canvasAudit:audit,
        fontsReady:audit.fontsReady,
        currentWorkerStage:audit.currentWorkerStage,
        workerStages:audit.workerStages.slice()
      };
      notify('انتهت مهلة إنشاء ملف PDF. لم يتم تنزيل ملف ناقص.','error');
      if (downloadButton) {
        downloadButton.disabled = false;
        downloadButton.textContent = 'إعادة المحاولة';
      }
    },(kind === 'comprehensive' || kind === 'signature' || kind === 'matrix') ? 120000 : 60000);

    Promise.resolve(boundedFontPromise).then(function () {
      if (popup.closed || !printableRoot.isConnected) {
        throw new Error('أُغلقت نافذة المعاينة قبل تجهيز محتوى PDF.');
      }
      return new Promise(function (resolve) {
        try { popup.requestAnimationFrame(function(){ resolve(); }); }
        catch (_) { resolve(); }
      });
    }).then(function () {
      var WorkerCtor = engine.Worker;
      var workerPrototype = WorkerCtor && WorkerCtor.prototype;
      audit.workerType = typeof WorkerCtor;
      if (workerPrototype) {
        ['set','from','toContainer','toCanvas','toPdf','outputPdf'].forEach(function (methodName) {
          var originalMethod = workerPrototype[methodName];
          if (typeof originalMethod !== 'function' || originalMethod.__examPdfStageAudit) return;
          var wrappedMethod = function () {
            var startedAt = Date.now();
            var stage = {method:methodName,at:startedAt};
            audit.currentWorkerStage = methodName;
            audit.workerStages.push(stage);
            var result = originalMethod.apply(this,arguments);
            if (result && typeof result.then === 'function') {
              Promise.resolve(result).then(function () {
                stage.resolvedAt = Date.now();
                stage.durationMs = stage.resolvedAt - startedAt;
                if (audit.currentWorkerStage === methodName) {
                  audit.currentWorkerStage = methodName + ':resolved';
                }
              },function (stageError) {
                stage.rejectedAt = Date.now();
                stage.durationMs = stage.rejectedAt - startedAt;
                stage.error = String(stageError && stageError.message || stageError);
                if (audit.currentWorkerStage === methodName) {
                  audit.currentWorkerStage = methodName + ':rejected';
                }
              });
            } else {
              stage.resolvedAt = Date.now();
              stage.durationMs = stage.resolvedAt - startedAt;
            }
            return result;
          };
          wrappedMethod.__examPdfStageAudit = true;
          wrappedMethod.__examPdfStageOriginal = originalMethod;
          workerPrototype[methodName] = wrappedMethod;
        });
      }
      audit.currentWorkerStage = 'engine-starting';
      return engine().set(options).from(printableRoot).outputPdf('blob');
    }).then(function (blob) {
      if (settled) return;
      if (!blob || blob.size < 1000 || blob.type !== 'application/pdf') {
        throw new Error('لم ينتج محرك PDF ملفاً صالحاً.');
      }
      root.__examPrintCenterDiagnostics.lastPdfCanvasAudit = audit;
      // A syntactically valid PDF can still contain only white raster pages.
      // Refuse that output rather than letting an empty report reach the user.
      if (audit.canvasCount < 1 || audit.nonWhiteSamples < 1) {
        throw new Error('التقرير لم يُرسم داخل ملف PDF؛ أوقفنا تنزيل صفحة بيضاء.');
      }
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = officialPdfFilename(kind,dates);
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      root.setTimeout(function(){ URL.revokeObjectURL(url); },60000);
      settled = true;
      root.clearTimeout(timeoutTimer);
      printing = false;
      notify('تم إنشاء ملف PDF والتحقق من احتوائه على محتوى مرئي.','success');
      if (downloadButton) {
        downloadButton.disabled = false;
        downloadButton.textContent = 'تم تنزيل PDF';
      }
      if (autoClose) root.setTimeout(function(){ try { if (!popup.closed) popup.close(); } catch (_) {} },1200);
    }).catch(function (error) {
      if (settled) return;
      settled = true;
      root.clearTimeout(timeoutTimer);
      printing = false;
      root.__examPrintCenterDiagnostics.lastPdfCanvasAudit = audit;
      root.__examPrintCenterDiagnostics.lastPdfError = {
        kind:kind,
        message:String(error && error.message || error),
        name:String(error && error.name || ''),
        at:Date.now(),
        canvasAudit:audit
      };
      notify('تعذر إنشاء ملف PDF: ' + val(error && error.message || error) + ' لم يتم تنزيل ملف فارغ.','error');
      if (downloadButton) {
        downloadButton.disabled = false;
        downloadButton.textContent = 'إعادة المحاولة';
      }
    }).finally(function () {
      restorePreviewStyles();
    });
    return true;
  }

  function downloadOfficialPdfFromSnapshot(kind, existingFrame, snapshotDates, snapshotHtml) {
    var dates = Array.isArray(snapshotDates) && snapshotDates.length
      ? snapshotDates.slice() : printDatesFromControls();
    if (!dates.length) {
      notify('لا توجد أيام اختبارات فعلية ضمن نطاق الطباعة المحدد.','error');
      return false;
    }
    var access = accessGate(kind);
    if (!access.ok) { notify(access.message,'error'); return false; }
    // Keep a direct-print validation as well as the shared preview validation;
    // all selected dates must remain real calendar dates before any popup opens.
    if (kind === 'signature' && !canPrintSignatureDates(dates)) return false;
    if (kind === 'comprehensive' && !canPrintSignatureDates(dates)) return false;
    if (printing) {
      notify('يجري حالياً تجهيز ملف PDF آخر. انتظر اكتماله ثم أعد المحاولة.');
      return false;
    }
    printing = true;
    root.__examPrintCenterDiagnostics = root.__examPrintCenterDiagnostics || {};
    root.__examPrintCenterDiagnostics.lastPdfStart = {
      kind:kind,
      dates:dates.slice(),
      htmlLength:typeof snapshotHtml === 'string' ? snapshotHtml.length : 0,
      engineContext:'standalone-preview-popup'
    };
    var opened = previewOfficialPopupFromSnapshot(kind,dates,snapshotHtml,true);
    if (!opened) {
      printing = false;
      delete root.__examPrintCenterDiagnostics.lastPdfStart;
      return false;
    }
    return true;
  }
  function printOfficial(kind) {
    return withPrintDataSnapshot(function () { return printOfficialFromSnapshot(kind); });
  }

  function printOfficialFromSnapshot(kind, snapshotDates, snapshotHtml) {
    if (printing) {
      root.__examPrintCenterDiagnostics = root.__examPrintCenterDiagnostics || {};
      root.__examPrintCenterDiagnostics.lastPdfAbort = {
        kind:kind,reason:'already-printing',activePdfFrameCount:document.querySelectorAll('iframe[title="مستند الاختبارات الرسمي لإنشاء PDF"]').length
      };
      return false;
    }
    // The official Print action must create and download a real PDF Blob on
    // desktop and mobile. It must never fall back to the browser's native print dialog.
    return downloadOfficialPdfFromSnapshot(kind, null, snapshotDates, snapshotHtml);
  }

  function refreshDateOptions() {
    var context = getPrintCenterDateContext();
    var records = context.records;
    var dates = context.dates;
    var fields = [
      ['official-print-date-from','من تاريخ'],
      ['official-print-date-to','إلى تاريخ']
    ];
    fields.forEach(function (pair) {
      var select = document.getElementById(pair[0]);
      if (!select) return;
      var current = select.value;
      select.innerHTML = '<option value="">'+pair[1]+'</option>' + dates.map(function (date) {
        return '<option value="'+esc(date)+'">'+esc(dayName(date,context.dayByDate.get(date))+' '+displayDate(date))+'</option>';
      }).join('');
      if (dates.includes(current)) select.value = current;
    });
    var from = document.getElementById('official-print-date-from');
    var to = document.getElementById('official-print-date-to');
    if (dates.length) {
      if (from && !from.value) from.value = dates[0];
      if (to && !to.value) to.value = dates[dates.length-1];
      var single = document.getElementById('official-print-date-single');
      if (single && !dates.includes(single.value)) single.value = dates[0];
    }
    renderOfficialPrintSingleDates(null,context);
    updateDateFilterControls(context);
    return dates.slice();
  }
  function isAuthenticatedViewer() {
    return typeof EXAM_COMMITTEES_VIEWER_MODE !== 'undefined' &&
      EXAM_COMMITTEES_VIEWER_MODE === true && typeof state !== 'undefined' && !!state &&
      !document.body.classList.contains('exam-booting') &&
      !document.body.classList.contains('exam-access-denied');
  }

  function accessGate(kind) {
    var authenticatedViewer = isAuthenticatedViewer();
    if (typeof state === 'undefined' || !state ||
        ((typeof examCloudAccess === 'undefined' || !examCloudAccess) && !authenticatedViewer)) {
      return { ok:false, message:'لم تكتمل مصادقة الكنترول. افتح قسم الاختبارات بعد تسجيل الدخول.' };
    }
    if (document.body.classList.contains('exam-booting') || document.body.classList.contains('exam-access-denied')) {
      return { ok:false, message:'لا يمكن الطباعة قبل اكتمال التحقق من صلاحية عرض الاختبارات.' };
    }
    if (typeof EXAM_CONTROL_IS_PREVIEW !== 'undefined' && EXAM_CONTROL_IS_PREVIEW) {
      return { ok:false, message:'الطباعة الرسمية غير متاحة من المعاينة المعزولة.' };
    }
    if (state.isDemoMode === true) return { ok:false, message:'البيانات في الوضع التجريبي؛ أوقفنا المستندات الرسمية.' };
    if (typeof examCloudRevision !== 'undefined' && Number(examCloudRevision) <= 0 &&
        !(typeof examCloudPendingPayload !== 'undefined' && !!examCloudPendingPayload)) {
      return { ok:false, message:'لا توجد نسخة بيانات كنترول محفوظة على الخادم أو نسخة محلية معلّقة للحفظ. لن نطبع الجدول الافتراضي كأنه بيانات رسمية.' };
    }
    // Readiness and synchronization never block official output. The sheets always
    // reflect the live in-memory schedule, committee assignments and manual floor-monitor duties as loaded.
    return { ok:true, message:'' };
  }

  function safeRefreshDateOptions() {
    try {
      refreshDateOptions();
      return true;
    } catch (error) {
      root.__examPrintCenterDiagnostics = root.__examPrintCenterDiagnostics || {};
      root.__examPrintCenterDiagnostics.dateRefreshError = String(error && error.message || error);
      notify('تعذر تحديث خيارات التاريخ. يمكنك متابعة المعاينة والطباعة بالنطاق المحفوظ.','error');
      return false;
    }
  }

  function handleViewerPrintClick(event) {
    if (event && event.__examPrintCenterHandled) return;
    if (event) event.__examPrintCenterHandled = true;
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    root.__examPrintCenterViewerDebug = root.__examPrintCenterViewerDebug || {};
    root.__examPrintCenterViewerDebug.clickCaptured = true;
    openSharedCenter(true);
  }

  function schedulePrintCenterHydration() {
    if (printCenterHydrationScheduled) return;
    var modal = document.getElementById('modal-print-center');
    if (!modal || modal.classList.contains('hidden')) return;
    printCenterHydrationScheduled = true;
    var prepareDates = function () {
      printCenterHydrationScheduled = false;
      if (!modal || modal.classList.contains('hidden')) return;
      var status = document.getElementById('official-print-date-status');
      if (status) status.textContent = 'جار تجهيز تواريخ المستندات الرسمية…';
      var startedAt = Date.now();
      safeRefreshDateOptions();
      var diagnostics = root.__examPrintCenterDiagnostics = root.__examPrintCenterDiagnostics || {};
      diagnostics.lastCenterDateHydrationMs = Date.now() - startedAt;
      var prepareWhatsApp = function () {
        if (!modal || modal.classList.contains('hidden')) return;
        try {
          renderWhatsAppDailyControls();
          diagnostics.lastWhatsAppHydrationAt = Date.now();
        } catch (error) {
          var whatsappStatus = document.getElementById('official-whatsapp-status');
          if (whatsappStatus) whatsappStatus.textContent =
            'تعذر تجهيز أدوات واتساب؛ تبقى المعاينة والطباعة متاحتين.';
          diagnostics.whatsappRenderError = String(error && error.message || error);
        }
      };
      if (typeof root.requestIdleCallback === 'function') {
        root.requestIdleCallback(prepareWhatsApp,{timeout:900});
      } else {
        root.setTimeout(prepareWhatsApp,120);
      }
    };
    if (typeof root.requestAnimationFrame === 'function') {
      // requestAnimationFrame runs before paint. Queue the heavy date-context
      // build as a separate task so the modal shell gets one visible frame first.
      root.requestAnimationFrame(function () {
        // One paint occurs between these frames; the second frame then queues
        // the data work for a later task instead of blocking the first display.
        root.requestAnimationFrame(function () {
          root.setTimeout(prepareDates,0);
        });
      });
    } else {
      root.setTimeout(prepareDates,32);
    }
  }

  function openSharedCenter(useAllDates) {
    // Opening is read-only. Keep the authorization decision explicit.
    var stateReady = typeof state !== 'undefined' && !!state;
    var hasAccessRecord = typeof examCloudAccess !== 'undefined' && !!examCloudAccess;
    var authenticatedViewer = isAuthenticatedViewer();
    var booting = document.body.classList.contains('exam-booting');
    var denied = document.body.classList.contains('exam-access-denied');
    var modal = document.getElementById('modal-print-center');
    var clickCaptured = !!(root.__examPrintCenterViewerDebug && root.__examPrintCenterViewerDebug.clickCaptured);
    var gatePassed = stateReady && (hasAccessRecord || authenticatedViewer) && !booting && !denied;
    root.__examPrintCenterViewerDebug = {
      clickCaptured:clickCaptured,
      stateReady:stateReady, hasAccessRecord:hasAccessRecord,
      authenticatedViewer:authenticatedViewer, booting:booting, denied:denied,
      modalFound:!!modal, modalParentIsBody:!!modal && modal.parentElement === document.body,
      gatePassed:gatePassed, opened:false
    };
    if (!gatePassed) {
      root.__examPrintCenterViewerDebug.blockReason = !stateReady ? 'state-not-ready' :
        (!hasAccessRecord && !authenticatedViewer ? 'no-view-access' :
          (booting ? 'booting' : (denied ? 'access-denied' : 'unknown')));
      notify('لا يمكن فتح مركز الطباعة قبل اكتمال التحقق من صلاحية عرض الاختبارات.');
      return false;
    }
    // Viewer entry opens the complete range; admin entry preserves the operator's current filter.
    if (useAllDates) {
      var dateMode = document.getElementById('official-print-date-mode');
      if (dateMode) dateMode.value = 'all';
    }
    if (modal) {
      modal.classList.remove('hidden');
      modal.style.setProperty('display','flex','important');
    }
    // Paint the center shell first. Official dates and optional WhatsApp
    // rosters are hydrated afterward, outside the click's blocking task.
    schedulePrintCenterHydration();
    root.__examPrintCenterViewerDebug.opened = !!modal && !modal.classList.contains('hidden');
    root.__examPrintCenterViewerDebug.display = modal ? getComputedStyle(modal).display : '';
    return !!modal && !modal.classList.contains('hidden');
  }
  function injectCenter() {
    var modal = document.getElementById('modal-print-center');
    // In viewer mode the admin shell is hidden. Keep this one shared modal as
    // a direct body child so both the admin header and viewer header can open it.
    if (modal && modal.parentElement !== document.body) document.body.appendChild(modal);
    if (modal && modal.dataset.printCenterViewerVisibilityBridge !== 'true') {
      modal.dataset.printCenterViewerVisibilityBridge = 'true';
      modal.addEventListener('click',function (event) {
        if (event.target === modal ||
            (event.target.closest && event.target.closest('#btn-close-print-center'))) {
          modal.style.removeProperty('display');
        }
      });
    }
    var host = modal && modal.querySelector('.glass-light');
    // The host markup now contains only the shell; no legacy print cards or actions remain.
    if (host && !document.getElementById('official-print-center-controls')) {
      var section = document.createElement('section');
      section.id = 'official-print-center-controls';
      section.className = 'rounded-2xl border border-slate-300 bg-white p-4 space-y-3';
      section.innerHTML =
        '<div><h3 class="text-sm font-black text-slate-900">المستندات الرسمية للاختبارات النهائية</h3>' +
        '<p class="mt-1 text-xs text-slate-600">سبعة مستندات رسمية مستقلة، وجميعها مرتبطة ببيانات الكنترول المحفوظة وقرارات المدير.</p></div>' +
        '<div class="rounded-xl border border-slate-300 bg-slate-50 p-3 space-y-2">' +
          '<strong class="block text-sm text-slate-900">نطاق التاريخ — يطبق على جميع المستندات الرسمية</strong>' +
          '<select id="official-print-date-mode" class="w-full rounded-lg border border-slate-300 bg-white p-2 text-sm">' +
            '<option value="all">كل أيام الاختبارات والمراقبة</option>' +
            '<option value="single">يوم واحد محدد</option>' +
            '<option value="range">من تاريخ إلى تاريخ</option>' +
          '</select>' +
          '<div id="official-print-date-single-wrap" class="hidden space-y-2"><span class="block text-xs font-bold text-slate-700">اختر اليوم من أزرار الأيام الموجودة في رسائل واتساب اليومية أدناه</span>' +
            '<input id="official-print-date-single" type="hidden" value=""></div>' +
          '<div id="official-print-date-range-wrap" class="hidden grid grid-cols-1 sm:grid-cols-2 gap-2">' +
            '<label class="block text-xs font-bold text-slate-700">من تاريخ<select id="official-print-date-from" class="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm"><option value="">من تاريخ</option></select></label>' +
            '<label class="block text-xs font-bold text-slate-700">إلى تاريخ<select id="official-print-date-to" class="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm"><option value="">إلى تاريخ</option></select></label>' +
          '</div><p id="official-print-date-status" class="text-xs font-bold text-slate-700" aria-live="polite"></p>' +
        '</div>' +
        '<section class="rounded-xl border border-emerald-300 bg-emerald-50 p-3 space-y-3" aria-labelledby="official-whatsapp-title">' +
          '<div><h3 id="official-whatsapp-title" class="text-sm font-black text-emerald-950">رسائل واتساب اليومية</h3></div>' +
          '<div id="official-whatsapp-days" class="flex flex-wrap gap-2" aria-label="أيام رسائل المراقبين"></div>' +
          '<p id="official-whatsapp-status" class="text-xs font-bold text-amber-800" aria-live="polite"></p>' +
'<div class="flex flex-wrap gap-2"><button type="button" data-wa-copy class="rounded-lg border border-emerald-700 bg-white px-4 py-2 text-xs font-extrabold text-emerald-900 disabled:opacity-40" disabled>نسخ الرسالة</button><button type="button" data-wa-open class="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-extrabold text-white disabled:opacity-40" disabled>فتح واتساب</button></div>' +
        '</section>' +
        '<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">' +
          '<div class="rounded-xl border border-slate-300 bg-white p-3 text-right text-slate-900"><strong class="block text-sm">1. جداول الاختبارات لجميع اللجان</strong><small>التاسع والعاشر والحادي عشر، المواد التفصيلية والشعب واللجان والأوقات.</small><div class="mt-2 flex gap-2"><button type="button" data-official-preview-kind="timetable" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-500 bg-white px-4 py-3 text-sm font-extrabold text-slate-900 shadow-sm active:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">معاينة</button><button type="button" data-official-print-kind="timetable" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-800 bg-slate-800 px-4 py-3 text-sm font-extrabold text-white shadow-sm active:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">طباعة</button></div></div>' +
          '<div class="rounded-xl border border-slate-300 bg-white p-3 text-right text-slate-900"><strong class="block text-sm">2. كشف توزيع المراقبين ومراقبي الدور</strong><small>أسماء المعلمين وتكليفات لجان المراقبة ومراقبو الدور للصفوف 9–12.</small><div class="mt-2 flex gap-2"><button type="button" data-official-preview-kind="matrix" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-500 bg-white px-4 py-3 text-sm font-extrabold text-slate-900 shadow-sm active:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">معاينة</button><button type="button" data-official-print-kind="matrix" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-800 bg-slate-800 px-4 py-3 text-sm font-extrabold text-white shadow-sm active:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">طباعة</button></div></div>' +
          '<div class="rounded-xl border border-slate-300 bg-white p-3 text-right text-slate-900"><strong class="block text-sm">3. كشف المراقبة اليومي</strong><small>كشف مستقل لكل يوم وفترة للصفوف 9–11، وكشف مستقل للصف الثاني عشر في أيام وفترات اختباراته الفعلية فقط. يتوفر PDF وملف Word قابل للتعديل من التاريخ والبيانات نفسيهما.</small><div class="mt-2 flex flex-wrap gap-2"><button type="button" data-official-preview-kind="signature" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-500 bg-white px-4 py-3 text-sm font-extrabold text-slate-900 shadow-sm active:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">معاينة</button><button type="button" data-official-print-kind="signature" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-800 bg-slate-800 px-4 py-3 text-sm font-extrabold text-white shadow-sm active:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">طباعة</button><button type="button" data-official-word-kind="signature" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] rounded-lg border-2 border-emerald-700 bg-emerald-700 px-3 py-3 text-sm font-extrabold text-white shadow-sm active:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">تحميل Word</button></div></div>' +
          '<div class="rounded-xl border border-slate-300 bg-white p-3 text-right text-slate-900"><strong class="block text-sm">4. كشف رصد ساعات المراقبة الفعلية للمعلمين</strong><small>اللجان الفعلية ومددها بالدقائق ومجموع الوقت لكل معلم.</small><div class="mt-2 flex gap-2"><button type="button" data-official-preview-kind="hours" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-500 bg-white px-4 py-3 text-sm font-extrabold text-slate-900 shadow-sm active:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">معاينة</button><button type="button" data-official-print-kind="hours" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-800 bg-slate-800 px-4 py-3 text-sm font-extrabold text-white shadow-sm active:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">طباعة</button></div></div>' +
          '<div class="rounded-xl border border-slate-300 bg-white p-3 text-right text-slate-900"><strong class="block text-sm">5. الكشف الشامل للجان والمراقبين (9–12)</strong><small>كشف رسمي متعدد الصفحات، يعرض اللجان والصفوف والمواد والأوقات وأسماء المراقبين والتوقيع، ويُبقي الثاني عشر في قسم مستقل.</small><div class="mt-2 flex gap-2"><button type="button" data-official-preview-kind="comprehensive" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-500 bg-white px-4 py-3 text-sm font-extrabold text-slate-900 shadow-sm active:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">معاينة</button><button type="button" data-official-print-kind="comprehensive" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-800 bg-slate-800 px-4 py-3 text-sm font-extrabold text-white shadow-sm active:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">طباعة</button></div></div>' +
          '<div class="rounded-xl border border-slate-300 bg-white p-3 text-right text-slate-900"><strong class="block text-sm">6. ملخص جدول الاختبارات واللجان حسب الصفوف والفترات</strong><small>كل صف ومادته وفترته وتوقيته واللجان التي تختبر فعلياً.</small><div class="mt-2 flex gap-2"><button type="button" data-official-preview-kind="summary" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-500 bg-white px-4 py-3 text-sm font-extrabold text-slate-900 shadow-sm active:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">معاينة</button><button type="button" data-official-print-kind="summary" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-800 bg-slate-800 px-4 py-3 text-sm font-extrabold text-white shadow-sm active:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">طباعة</button></div></div>' +
          '<div class="rounded-xl border border-slate-300 bg-white p-3 text-right text-slate-900"><strong class="block text-sm">7. كشف تفريغ المواد للتصحيح</strong><small>كل مادة وصف وتاريخ اختبار وقرار التفريغ أو عدم التفريغ وتاريخ التفريغ الذي اعتمده المدير.</small><div class="mt-2 flex gap-2"><button type="button" data-official-preview-kind="release" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-500 bg-white px-4 py-3 text-sm font-extrabold text-slate-900 shadow-sm active:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">معاينة</button><button type="button" data-official-print-kind="release" class="relative z-10 pointer-events-auto touch-manipulation select-none min-h-[44px] min-w-[76px] rounded-lg border-2 border-slate-800 bg-slate-800 px-4 py-3 text-sm font-extrabold text-white shadow-sm active:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" style="position:relative;z-index:10;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:rgba(4,120,87,.18)">طباعة</button></div></div>' +
        '</div>' +
        '<section class="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">' +
          '<strong class="block text-sm text-amber-950">طباعة الصف الثاني عشر (مستقل)</strong>' +
          '<p class="text-xs text-amber-900">تقرير مراقبي الصف الثاني عشر منفصل عن كشوف الصفوف 9–11 وحسابات نصابها.</p>' +
          '<button type="button" data-official-grade12-print class="rounded-lg border border-amber-400 bg-white px-3 py-2 text-xs font-bold text-amber-950">طباعة تقرير الصف الثاني عشر</button>' +
        '</section>';
      host.appendChild(section);
      section.addEventListener('click',function (event) {
        var printDayButton = event.target.closest('[data-official-print-date]');
        if (printDayButton) {
          renderOfficialPrintSingleDates(printDayButton.getAttribute('data-official-print-date'));
          updateDateFilterControls();
          return;
        }
        var dayButton = event.target.closest('[data-wa-date]');
        if (dayButton) {
          renderWhatsAppDailyControls(dayButton.getAttribute('data-wa-date'));
          return;
        }
        var openButton = event.target.closest('[data-wa-open]');
        if (openButton && !openButton.disabled) {
          var selectedDate = section.dataset.whatsappSelectedDate || '';
          var message = whatsappDailyMessage(selectedDate,whatsappDailyModel(selectedDate));
          if (message) root.open('https://wa.me/?text=' + encodeURIComponent(message),'_blank');
        }
      });
      section.addEventListener('change',function (event) {
        if (event.target && event.target.matches('#official-print-date-mode')) {
          if (event.target.value === 'single') {
            var center = document.getElementById('official-print-center-controls');
            renderOfficialPrintSingleDates(center && center.dataset.whatsappSelectedDate || '');
          }
          updateDateFilterControls();
        } else if (event.target && event.target.matches('#official-print-date-from,#official-print-date-to')) updateDateFilterControls();
      });
      section.addEventListener('click',function (event) {
        var grade12Target=event.target.closest('[data-official-grade12-print]');
        if (grade12Target) {
          var modal=document.getElementById('modal-print-center');
          if (modal) modal.classList.add('hidden');
          if (typeof root.executePrint === 'function') root.executePrint('grade12');
          else notify('تعذر تهيئة تقرير الصف الثاني عشر المستقل.','error');
          return;
        }
        var target=event.target.closest('[data-official-preview-kind],[data-official-print-kind],[data-official-word-kind]');
        if (!target) return;
        // A touch/pen pointerup may already have executed this action. Consume
        // its synthetic click here, but keep normal desktop clicks on the
        // section's own delegated path instead of swallowing them at window.
        var pointerAge = target.__examPrintPointerAt
          ? Date.now() - target.__examPrintPointerAt : Infinity;
        if (pointerAge < 900) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        var isPreview = target.hasAttribute('data-official-preview-kind');
        var isWord = target.hasAttribute('data-official-word-kind');
        var kind = target.getAttribute(isPreview ? 'data-official-preview-kind' :
          (isWord ? 'data-official-word-kind' : 'data-official-print-kind'));
        root.__examPrintCenterLastAction = { kind:kind, action:isPreview ? 'preview' : (isWord ? 'word' : 'print'), source:'section-click', started:true, at:Date.now() };
        try {
          var succeeded = isPreview ? previewOfficial(kind) : (isWord ? downloadSignatureWord(kind) : printOfficial(kind));
          root.__examPrintCenterLastAction.succeeded = !!succeeded;
          root.__examPrintCenterLastAction.dialogOpened = !!(isPreview && root.__examPrintCenterLastPreview);
          if (!succeeded && !root.__examPrintCenterLastAction.dialogOpened) {
            root.__examPrintCenterLastAction.reason = 'action-returned-false';
          }
        } catch (error) {
          root.__examPrintCenterLastAction.error = String(error && error.message || error);
          notify('تعذر تنفيذ أمر المعاينة أو الطباعة: ' + String(error && error.message || error), 'error');
        }
      });
      // WhatsApp is optional and potentially expensive. It is prepared lazily
      // after the print-center shell becomes visible, not during app startup.
    }
    var viewerActions = document.querySelector('#exam-viewer-root .exam-viewer-header .flex.flex-wrap.items-center.gap-2');
    if (viewerActions && !document.getElementById('exam-viewer-print-center-button')) {
      var button = document.createElement('button');
      button.id='exam-viewer-print-center-button'; button.type='button';
      button.dataset.printCenterHandler='true';
      button.className='rounded-xl px-4 py-2 text-xs font-extrabold text-white border border-white/20';
      button.style.background='rgba(255,255,255,.10)'; button.textContent='مركز الطباعة';
      var themeButton=document.getElementById('exam-viewer-theme-toggle');
      viewerActions.insertBefore(button,themeButton||null);
      button.addEventListener('click',handleViewerPrintClick);
    } else if (document.getElementById('exam-viewer-print-center-button') &&
               document.getElementById('exam-viewer-print-center-button').dataset.printCenterHandler !== 'true') {
      var existingViewerButton=document.getElementById('exam-viewer-print-center-button');
      existingViewerButton.dataset.printCenterHandler='true';
      existingViewerButton.addEventListener('click',handleViewerPrintClick);
    }
  }
  function initialize() {
    if (initialized) return;
    initialized = true;
    // The legacy modal lives inside the manager shell, which is hidden in viewer mode.
    // Move the same node to body so the authenticated read-only viewer can open it.
    var sharedModal = document.getElementById('modal-print-center');
    if (sharedModal && sharedModal.parentElement !== document.body) {
      document.body.appendChild(sharedModal);
    }
    // Register event routes before injecting optional Print Center content.
    // A rendering error in a companion panel must not leave visible buttons inert.
    // Resolve official print actions from both real touch pointer-up and click.
    // Some Android WebViews deliver a visual pressed state but fail to synthesize
    // a dependable click after nested modal handlers have cancelled propagation.
    function dispatchPrintCenterAction(event, isPointer) {
      var target = event.target && event.target.nodeType === 1
        ? event.target : (event.target && event.target.parentElement);
      if (!target || !target.closest) return false;
      var dayButton = target.closest('[data-wa-date]');
      var copyButton = target.closest('[data-wa-copy]');
      var openButton = target.closest('[data-wa-open]');
      var grade12Button = target.closest('[data-official-grade12-print]');
      var previewButton = target.closest('[data-official-preview-kind]');
      var printButton = target.closest('[data-official-print-kind]');
      var wordButton = target.closest('[data-official-word-kind]');
      var actionButton = dayButton || copyButton || openButton || grade12Button || previewButton || printButton || wordButton;
      if (!actionButton) return false;
      // A touch tap can produce pointerup followed by a synthetic click. The
      // capture listener owns both events; suppress the duplicate click here
      // before it reaches injectCenter()'s delegated section click listener.
      var pointerAge = actionButton.__examPrintPointerAt
        ? Date.now() - actionButton.__examPrintPointerAt : Infinity;
      if ((!isPointer && pointerAge < 900) || (isPointer && pointerAge < 900)) {
        event.preventDefault();
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
        return true;
      }
      if (isPointer) actionButton.__examPrintPointerAt = Date.now();
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
      try {
        if (dayButton) {
          renderWhatsAppDailyControls(dayButton.getAttribute('data-wa-date'));
          return true;
        }
        var selectedDate = (document.getElementById('official-print-center-controls') || {}).dataset?.whatsappSelectedDate || '';
        if (copyButton) {
          copyWhatsAppDailyMessage(selectedDate);
          return true;
        }
        if (openButton) {
          if (openButton.disabled) return true;
          var message = whatsappDailyMessage(selectedDate,whatsappDailyModel(selectedDate));
          if (message) {
            var opened = root.open('https://wa.me/?text=' + encodeURIComponent(message), '_blank');
            if (!opened) notify('منع المتصفح فتح واتساب. استخدم «نسخ الرسالة» ثم افتح واتساب يدوياً.', 'error');
          }
          return true;
        }
        if (wordButton) {
          downloadSignatureWord(wordButton.getAttribute('data-official-word-kind'));
          return true;
        }
        if (grade12Button) {
          var modal = document.getElementById('modal-print-center');
          if (modal) { modal.classList.add('hidden'); modal.style.removeProperty('display'); }
          if (typeof root.executePrint === 'function') root.executePrint('grade12');
          else notify('تعذر تهيئة تقرير الصف الثاني عشر المستقل.','error');
          return true;
        }
        var kind = (previewButton || printButton).getAttribute(previewButton ? 'data-official-preview-kind' : 'data-official-print-kind');
        root.__examPrintCenterLastAction = { kind:kind, action:previewButton ? 'preview' : 'print', source:event.__examPrintCenterSource || (isPointer ? 'pointerup' : 'window-click'), started:true, at:Date.now() };
        var succeeded = previewButton ? previewOfficial(kind) : printOfficial(kind);
        root.__examPrintCenterLastAction.succeeded = !!succeeded;
        root.__examPrintCenterLastAction.dialogOpened = !!(previewButton && root.__examPrintCenterLastPreview);
        if (!succeeded && !root.__examPrintCenterLastAction.dialogOpened) {
          root.__examPrintCenterLastAction.reason = 'action-returned-false';
        }
        return true;
      } catch (error) {
        root.__examPrintCenterLastAction = {
          action:previewButton ? 'preview' : (printButton ? 'print' : 'other'),
          error:String(error && error.message || error), at:Date.now()
        };
        notify('تعذر تنفيذ أمر المعاينة أو الطباعة: ' + String(error && error.message || error), 'error');
        return true;
      }
    }
    root.addEventListener('pointerup',function(event) {
      if (event && (event.pointerType === 'touch' || event.pointerType === 'pen')) {
        dispatchPrintCenterAction(event,true);
      }
    },true);
    function cancelTouchEvent(event) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
      if (event && typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
    }
    function dispatchPrintCenterTouch(event) {
      var touch = event && event.changedTouches && event.changedTouches[0];
      if (!touch) return false;
      var actionSelector =
        '[data-official-preview-kind],[data-official-print-kind],[data-wa-date],[data-preview-print],[data-preview-close],#btn-print-menu,#exam-viewer-print-center-button';
      // Touch Events retain their original target even when the finger drifts
      // before release. Prefer that target; use hit-testing only as a fallback
      // for embedded browsers that retarget the event to a wrapper.
      var origin = event.target && event.target.nodeType === 1
        ? event.target : (event.target && event.target.parentElement);
      var action = origin && origin.closest ? origin.closest(actionSelector) : null;
      if (!action) {
        var hit = null;
        try { hit = document.elementFromPoint(touch.clientX, touch.clientY); } catch (_) {}
        action = hit && hit.closest ? hit.closest(actionSelector) : null;
      }
      if (!action) return false;
      var pointerAge = action.__examPrintPointerAt ? Date.now() - action.__examPrintPointerAt : Infinity;
      // Pointer Events may already have handled this same physical tap.
      if (pointerAge < 900) {
        cancelTouchEvent(event);
        return true;
      }
      if (action.matches('[data-official-preview-kind],[data-official-print-kind],[data-wa-date]')) {
        var proxy = {
          target:action,
          __examPrintCenterSource:'touchend',
          preventDefault:function(){ cancelTouchEvent(event); },
          stopPropagation:function(){ if (event.stopPropagation) event.stopPropagation(); },
          stopImmediatePropagation:function(){ if (event.stopImmediatePropagation) event.stopImmediatePropagation(); }
        };
        return dispatchPrintCenterAction(proxy,true);
      }
      action.__examPrintPointerAt = Date.now();
      cancelTouchEvent(event);
      if (action.id === 'btn-print-menu') {
        openSharedCenter(false);
        return true;
      }
      if (action.id === 'exam-viewer-print-center-button') {
        handleViewerPrintClick();
        return true;
      }
      var directAction = action.__examPrintDirectAction;
      if (typeof directAction === 'function') {
        directAction();
        return true;
      }
      return false;
    }
    // Fallback for Android WebView builds that deliver touchend but fail to
    // synthesize pointerup/click. The shared timestamp prevents duplicate work
    // when a browser emits more than one event for the same tap.
    root.addEventListener('touchend',dispatchPrintCenterTouch,{capture:true,passive:false});
    root.addEventListener('click',function(event) {
      var target = event.target && event.target.nodeType === 1
        ? event.target : (event.target && event.target.parentElement);
      var touchAction = target && target.closest
        ? target.closest('[data-preview-print],[data-preview-close],#btn-print-menu,#exam-viewer-print-center-button')
        : null;
      if (touchAction && touchAction.__examPrintPointerAt &&
          Date.now() - touchAction.__examPrintPointerAt < 900) {
        cancelTouchEvent(event);
        return;
      }
      // Real pointer/touch interactions were handled above. Let ordinary
      // desktop mouse clicks on official report buttons reach the section's
      // delegated handler; window-capture interception swallowed those clicks.
      var officialAction = target && target.closest
        ? target.closest('[data-official-preview-kind],[data-official-print-kind]')
        : null;
      if (officialAction) return;
      dispatchPrintCenterAction(event,false);
    },true);
    // Use delegated handling because the viewer header is re-rendered after cloud hydration.
    // The print action is read-only and remains available to authenticated view-only users.
    // Capture at window level before viewer header listeners can stop bubbling.
    root.addEventListener('click',function (event) {
      var target = event.target && event.target.nodeType === 1
        ? event.target : (event.target && event.target.parentElement);
      var viewerButton = target && target.closest
        ? target.closest('#exam-viewer-print-center-button') : null;
      if (!viewerButton) return;
      handleViewerPrintClick(event);
    },true);
    document.getElementById('btn-print-menu')?.addEventListener('click',function () {
      root.setTimeout(function () {
        var modal = document.getElementById('modal-print-center');
        if (modal && !modal.classList.contains('hidden')) schedulePrintCenterHydration();
      },0);
    });
    // All core event routes are now installed. Render the optional control
    // surface afterward and keep its errors from preventing future actions.
    try {
      injectCenter();
    } catch (error) {
      root.__examPrintCenterDiagnostics = root.__examPrintCenterDiagnostics || {};
      root.__examPrintCenterDiagnostics.injectError = String(error && error.message || error);
      notify('تعذر تجهيز بعض عناصر مركز الطباعة؛ أعد فتح المركز بعد اكتمال تحميل البيانات.','error');
    }
    root.__examPrintCenterDiagnostics = Object.assign(root.__examPrintCenterDiagnostics || {}, {
      initialized:true,
      eventRoutesReady:true,
      controlsReady:!!document.getElementById('official-print-center-controls')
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
            !document.body.classList.contains('exam-access-denied') &&
            ((typeof examCloudAccess !== 'undefined' && !!examCloudAccess) || isAuthenticatedViewer())) {
          requested = false;
          openSharedCenter(true);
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
    timetableModel:timetableModel, timetableHtml:timetableHtml, releaseModel:releaseModel, releaseHtml:releaseHtml,
    whatsappDailyDates:whatsappDailyDates, whatsappDailyModel:whatsappDailyModel, whatsappDailyMessage:whatsappDailyMessage,
    whatsappPeriodNumber:whatsappPeriodNumber, matrixModel:matrixModel,
    matrixHtml:matrixHtml, signatureModel:signatureModel, signatureHtml:signatureHtml, downloadSignatureWord:downloadSignatureWord, comprehensiveReportHtml:comprehensiveReportHtml,
    hoursModel:hoursModel, hoursHtml:hoursHtml, summaryModel:summaryModel, summaryHtml:summaryHtml,
    printOfficial:printOfficial, previewOfficial:previewOfficial, refreshDateOptions:refreshDateOptions,
    openCenter:function () { return openSharedCenter(false); }
  };
  if (root.document) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',initialize,{once:true});
    else initialize();
  }
})(window);
