/* Read-only data adapters for the live School Day Pulse dashboard. */
(function (root) {
  'use strict';

  function parseAttendanceKey(key) {
    const value = String(key || '');
    const marker = value.lastIndexOf('_p');
    if (marker < 0) return { date: '', className: '', period: 0 };
    const before = value.slice(0, marker);
    const split = before.indexOf('_');
    if (split < 0) return { date: '', className: '', period: Number(value.slice(marker + 2)) || 0 };
    return {
      date: before.slice(0, split),
      className: before.slice(split + 1),
      period: Number(value.slice(marker + 2)) || 0
    };
  }

  function toTime(value) {
    if (!value) return null;
    const parsed = Date.parse(String(value));
    return Number.isFinite(parsed) ? parsed : null;
  }

  function latestValue(current, candidate) {
    if (!candidate) return current || '';
    if (!current) return candidate;
    const left = toTime(current);
    const right = toTime(candidate);
    return right !== null && (left === null || right > left) ? candidate : current;
  }

  function collectAttendance(database, date) {
    const absent = new Map();
    const escape = new Map();
    const classes = new Set();
    const sessions = [];
    let sessionCount = 0;
    let denominator = 0;
    let latestTimestamp = '';

    Object.entries(database && database.attendance || {}).forEach(([key, session]) => {
      if (!session || !session.records || typeof session.records !== 'object') return;
      const parsed = parseAttendanceKey(key);
      const sessionDate = String(session.date || parsed.date || '');
      if (sessionDate !== String(date)) return;
      const className = String(session.className || parsed.className || '').trim();
      const period = Number(session.period || parsed.period);
      if (!className) return;

      sessionCount += 1;
      classes.add(className);
      const timestamp = session.timestamp || session.updated_at || '';
      latestTimestamp = latestValue(latestTimestamp, timestamp);
      sessions.push({
        className,
        period: Number.isInteger(period) && period > 0 ? period : 0,
        teacher: String(session.teacher || ''),
        timestamp: String(timestamp || '')
      });

      Object.entries(session.records).forEach(([studentName, recordValue]) => {
        const name = String(studentName || '').trim();
        if (!name) return;
        const status = String(recordValue && typeof recordValue === 'object'
          ? (recordValue.status || '')
          : (recordValue || ''));
        if (status !== 'absent' && status !== 'escape') return;

        const collection = status === 'absent' ? absent : escape;
        const identity = className + '|' + name;
        let row = collection.get(identity);
        if (!row) {
          row = {
            name,
            className,
            periods: [],
            teachers: [],
            timestamps: [],
            reasons: []
          };
          collection.set(identity, row);
        }
        if (Number.isInteger(period) && period > 0 && !row.periods.includes(period)) row.periods.push(period);
        if (session.teacher && !row.teachers.includes(String(session.teacher))) row.teachers.push(String(session.teacher));
        if (timestamp && !row.timestamps.includes(String(timestamp))) row.timestamps.push(String(timestamp));
        if (recordValue && typeof recordValue === 'object') {
          const reason = String(recordValue.reason || recordValue.note || recordValue.absenceReason || '').trim();
          if (reason && !row.reasons.includes(reason)) row.reasons.push(reason);
        }
      });
    });

    Array.from(classes).forEach(className => {
      const students = Array.isArray(database && database.students && database.students[className])
        ? database.students[className] : [];
      denominator += students.length;
    });

    const finalize = map => Array.from(map.values()).map(row => ({
      ...row,
      periods: row.periods.sort((a, b) => a - b),
      teachers: row.teachers.sort((a, b) => a.localeCompare(b, 'ar')),
      timestamps: row.timestamps.sort(),
      reasons: row.reasons.sort((a, b) => a.localeCompare(b, 'ar'))
    })).sort((a, b) =>
      a.className.localeCompare(b.className, 'ar', { numeric: true }) ||
      a.name.localeCompare(b.name, 'ar')
    );

    return {
      absent: finalize(absent),
      escape: finalize(escape),
      classes: Array.from(classes).sort((a, b) => a.localeCompare(b, 'ar', { numeric: true })),
      sessions,
      sessionCount,
      denominator,
      ready: sessionCount > 0 && denominator > 0,
      latestTimestamp
    };
  }

  function collectBehavior(database, date, normalizeBehaviorRecord) {
    const rows = new Map();
    let sessionCount = 0;
    let latestTimestamp = '';

    Object.entries(database && database.behaviors || {}).forEach(([key, session]) => {
      if (!session || !session.records || typeof session.records !== 'object') return;
      const parsed = parseAttendanceKey(key);
      const sessionDate = String(session.date || parsed.date || '');
      if (sessionDate !== String(date)) return;
      const className = String(session.className || parsed.className || '').trim();
      const period = Number(session.period || parsed.period);
      if (!className) return;

      sessionCount += 1;
      latestTimestamp = latestValue(latestTimestamp, session.timestamp || session.updated_at || '');
      Object.entries(session.records).forEach(([studentName, value]) => {
        const name = String(studentName || '').trim();
        if (!name) return;
        const normalized = typeof normalizeBehaviorRecord === 'function'
          ? normalizeBehaviorRecord(value) : { types: [], note: '' };
        const types = Array.isArray(normalized && normalized.types) ? normalized.types : [];
        types.filter(type => type && type !== 'normal').forEach(type => {
          const label = String(type);
          const key = [className, period, name, label].join('|');
          const previous = rows.get(key);
          rows.set(key, {
            name,
            className,
            period: Number.isInteger(period) && period > 0 ? period : 0,
            type: label,
            note: String(normalized.note || (previous && previous.note) || ''),
            teacher: String(session.teacher || ''),
            timestamp: String(session.timestamp || session.updated_at || '')
          });
        });
      });
    });

    return {
      rows: Array.from(rows.values()).sort((a, b) =>
        a.className.localeCompare(b.className, 'ar', { numeric: true }) ||
        a.period - b.period ||
        a.name.localeCompare(b.name, 'ar')
      ),
      sessionCount,
      ready: sessionCount > 0,
      latestTimestamp
    };
  }

  function resolveSchedule(periodSettings, nowMinutes, isSchoolDay, formatClock, labels) {
    const raw = Array.isArray(periodSettings) ? periodSettings : [];
    const periods = [];
    let invalid = false;
    const clock = typeof formatClock === 'function' ? formatClock : value => String(value);
    const periodLabels = labels || {};

    raw.forEach((item, index) => {
      const startText = String(item && item.start || '').trim();
      const endText = String(item && item.end || '').trim();
      if (!startText && !endText) return;
      const parse = value => {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
        const parts = value.split(':').map(Number);
        return parts[0] * 60 + parts[1];
      };
      const start = parse(startText);
      const end = parse(endText);
      if (start === null || end === null || end <= start) {
        invalid = true;
        return;
      }
      periods.push({
        number: index + 1,
        label: String(periodLabels[index + 1] || ('الحصة ' + (index + 1))),
        start,
        end,
        startLabel: clock(start),
        endLabel: clock(end)
      });
    });

    for (let index = 1; index < periods.length; index += 1) {
      if (periods[index].start < periods[index - 1].start ||
          periods[index].start < periods[index - 1].end) invalid = true;
    }

    const valid = periods.length > 0 && !invalid;
    let state = {
      kind: 'unknown',
      title: 'الحصة الحالية غير محددة',
      description: 'تعذر تحديد الحصة من الأوقات المحفوظة.',
      progress: 0,
      startLabel: '',
      endLabel: '',
      remaining: null,
      period: null,
      next: null,
      previous: null
    };
    let current = null;
    let next = null;
    let previous = null;

    if (!isSchoolDay) {
      state = { ...state, kind: 'closed', title: 'لا يوجد دوام دراسي اليوم', description: 'لا توجد حصص دراسية مجدولة لهذا اليوم.' };
    } else if (!periods.length) {
      state = { ...state, kind: 'pending', title: 'بانتظار ضبط أوقات الحصص', description: 'لم تُحفظ أوقات حصص مكتملة في إعدادات الجدول.' };
    } else if (!valid) {
      state = { ...state, kind: 'invalid', title: 'الحصة الحالية غير محددة', description: 'يرجى مراجعة أوقات الحصص المحفوظة.' };
    } else {
      current = periods.find(item => Number(nowMinutes) >= item.start && Number(nowMinutes) < item.end) || null;
      next = periods.find(item => item.start > Number(nowMinutes)) || null;
      previous = periods.filter(item => item.end <= Number(nowMinutes)).slice(-1)[0] || null;

      if (current) {
        const duration = current.end - current.start;
        const elapsed = Number(nowMinutes) - current.start;
        state = {
          kind: 'current',
          title: current.label,
          description: 'الحصة جارية الآن.',
          progress: Math.max(0, Math.min(100, Math.round(elapsed / duration * 100))),
          startLabel: current.startLabel,
          endLabel: current.endLabel,
          remaining: Math.max(0, current.end - Number(nowMinutes)),
          period: current,
          next: null,
          previous: null
        };
      } else if (next && previous && Number(nowMinutes) >= previous.end && Number(nowMinutes) < next.start) {
        const duration = next.start - previous.end;
        const elapsed = Number(nowMinutes) - previous.end;
        const isMainBreak = previous.number === 3 && next.number === 4 && duration >= 10;
        state = {
          kind: 'break',
          title: isMainBreak ? 'الفسحة المدرسية' : 'فاصل بين الحصص',
          description: 'فاصل زمني بين الحصص وفق الأوقات المحفوظة.',
          progress: duration > 0 ? Math.max(0, Math.min(100, Math.round(elapsed / duration * 100))) : 0,
          startLabel: previous.endLabel,
          endLabel: next.startLabel,
          remaining: Math.max(0, next.start - Number(nowMinutes)),
          period: null,
          next,
          previous
        };
      } else if (next && !previous) {
        state = {
          kind: 'before',
          title: 'قبل بداية الحصص',
          description: 'تبدأ ' + next.label + ' عند ' + next.startLabel + '.',
          progress: 0,
          startLabel: next.startLabel,
          endLabel: next.endLabel,
          remaining: Math.max(0, next.start - Number(nowMinutes)),
          period: null,
          next,
          previous: null
        };
      } else {
        state = {
          kind: 'finished',
          title: 'انتهت الحصص الدراسية',
          description: 'اكتملت أوقات الحصص المحفوظة لهذا اليوم.',
          progress: 100,
          startLabel: previous ? previous.startLabel : '',
          endLabel: previous ? previous.endLabel : '',
          remaining: null,
          period: previous,
          next: null,
          previous
        };
      }
    }

    const timeline = periods.map(item => {
      let status = 'scheduled';
      if (valid && isSchoolDay) {
        status = Number(nowMinutes) >= item.end ? 'done' :
          Number(nowMinutes) >= item.start && Number(nowMinutes) < item.end ? 'current' : 'upcoming';
      }
      const progress = status === 'done' ? 100 :
        status === 'current' ? Math.max(0, Math.min(100, Math.round((Number(nowMinutes) - item.start) / (item.end - item.start) * 100))) : 0;
      return {
        ...item,
        status,
        progress,
        gapAfter: periods.find(nextItem => nextItem.number === item.number + 1)
          ? Math.max(0, periods.find(nextItem => nextItem.number === item.number + 1).start - item.end) : 0
      };
    });

    return {
      periods: timeline,
      configuredPeriods: periods.length,
      valid,
      state
    };
  }

  function collectClassCoverage(classNames, attendance, date, periodNumber, hasCurrentPeriod) {
    const classes = Array.from(new Set((Array.isArray(classNames) ? classNames : [])
      .map(value => String(value || '').trim()).filter(Boolean)));
    const sessions = Array.isArray(attendance && attendance.sessions) ? attendance.sessions : [];
    const byClass = new Map();
    sessions.filter(session =>
      Number(session.period) === Number(periodNumber) &&
      session.className
    ).forEach(session => {
      const previous = byClass.get(String(session.className));
      if (!previous || (toTime(session.timestamp) || 0) > (toTime(previous.timestamp) || 0)) {
        byClass.set(String(session.className), session);
      }
    });
    const recorded = classes.filter(className => byClass.has(className)).sort((a, b) => a.localeCompare(b, 'ar', { numeric: true }));
    const remaining = classes.filter(className => !byClass.has(className)).sort((a, b) => a.localeCompare(b, 'ar', { numeric: true }));
    return {
      total: classes.length,
      recordedCount: recorded.length,
      remainingCount: remaining.length,
      recorded: recorded.map(className => ({ className, ...byClass.get(className) })),
      remaining: remaining.map(className => ({ className })),
      currentPeriod: hasCurrentPeriod ? Number(periodNumber) : 0,
      ready: hasCurrentPeriod && classes.length > 0
    };
  }

  function collectTeacherAbsences(archiveRows, dutyRows, teachers, date) {
    const byName = new Map();
    const directory = new Map((Array.isArray(teachers) ? teachers : []).map(teacher =>
      [String(teacher && teacher.name || '').trim(), teacher]
    ));
    const ensure = name => {
      const key = String(name || '').trim();
      if (!key) return null;
      if (!byName.has(key)) {
        const teacher = directory.get(key) || {};
        const permissions = teacher.permissions || {};
        byName.set(key, {
          name: key,
          department: String(teacher.departmentName || teacher.department || permissions.department || permissions.category || 'غير محدد'),
          reason: '',
          assignments: [],
          reports: []
        });
      }
      return byName.get(key);
    };

    (Array.isArray(archiveRows) ? archiveRows : []).forEach(row => {
      if (String(row && row.assignmentDate || '') !== String(date || '') ||
          String(row && row.status || 'assigned') === 'cancelled') return;
      const teacherName = String(row && row.absentTeacherName || '').trim();
      const teacher = ensure(teacherName);
      if (!teacher) return;
      teacher.department = String(row.absentTeacherDepartment || row.departmentName || row.department || teacher.department || 'غير محدد');
      teacher.reason = teacher.reason || String(row.absenceReason || row.reason || '');
      const assignment = {
        period: Number(row.period) || 0,
        className: String(row.className || ''),
        subject: String(row.subject || ''),
        substituteTeacherName: String(row.substituteTeacherName || ''),
        status: String(row.status || 'assigned')
      };
      const identity = [assignment.period, assignment.className, assignment.substituteTeacherName].join('|');
      if (!teacher.assignments.some(item => [item.period, item.className, item.substituteTeacherName].join('|') === identity)) {
        teacher.assignments.push(assignment);
      }
    });

    (Array.isArray(dutyRows) ? dutyRows : []).forEach(row => {
      if (String(row && row.date || '') !== String(date || '') ||
          String(row && row.status || '') !== 'absence' ||
          String(row && row.className || '') === '__CLEAN__') return;
      const teacher = ensure(row && row.teacherName);
      if (!teacher) return;
      teacher.reports.push({
        className: String(row.className || ''),
        period: Number(row.period) || 0,
        subject: String(row.subject || ''),
        reportedBy: String(row.reportedBy || ''),
        createdAt: String(row.createdAt || ''),
        reviewedBy: String(row.reviewedBy || '')
      });
    });

    return Array.from(byName.values()).map(teacher => ({
      ...teacher,
      assignments: teacher.assignments.sort((a, b) => a.period - b.period),
      reports: teacher.reports.sort((a, b) => a.period - b.period),
      hasReserve: teacher.assignments.length > 0
    })).sort((a, b) =>
      a.department.localeCompare(b.department, 'ar') || a.name.localeCompare(b.name, 'ar')
    );
  }

  function countUniqueLateTeachers(rows) {
    return new Set((Array.isArray(rows) ? rows : [])
      .map(row => String(row && row.teacher_name || '').trim()).filter(Boolean)).size;
  }

  root.AdminSchoolDayPulseData = Object.freeze({
    collectAttendance,
    collectBehavior,
    resolveSchedule,
    collectClassCoverage,
    collectTeacherAbsences,
    countUniqueLateTeachers
  });
})(typeof window !== 'undefined' ? window : globalThis);
