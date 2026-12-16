let examViewerGradeFilter = "all";
let examViewerDateFilter = "all";
let examViewerSearchQuery = "";
let examViewerDateFrom = "";
let examViewerDateTo = "";

function examViewerDateKey(value) {
  return String(value || "").slice(0, 10).replace(/-/g, "/");
}

function examViewerTodayKey(offsetDays) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Muscat",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const date = new Date(Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day) + (Number(offsetDays) || 0),
    12
  ));
  return date.getUTCFullYear() + "/" +
    String(date.getUTCMonth() + 1).padStart(2, "0") + "/" +
    String(date.getUTCDate()).padStart(2, "0");
}

function examViewerGradeKey(gradeOrStage) {
  const raw = String(gradeOrStage || "").trim();
  if (!raw) return "unknown";
  const direct = (state.examStages || []).find(item =>
    String(item.id || "").toLowerCase() === raw.toLowerCase()
  );
  if (direct) return direct.id;
  const exact = (state.examStages || []).find(item =>
    String(item.label || "").trim() === raw
  );
  if (exact) return exact.id;
  const normalized = normalizeExamViewerSearchText(raw);
  const numericStages = { "9": "grade9", "10": "grade10", "11": "grade11", "12": "grade12" };
  if (numericStages[raw]) return numericStages[raw];
  const stageIdAlias = raw.toLowerCase().replace(/[_-]/g, "");
  if (/^grade(9|10|11|12)$/.test(stageIdAlias)) return stageIdAlias;
  if (digits) return "grade" + digits;
  if (normalized.includes("ثاني عشر") || normalized.includes("الثاني عشر")) return "grade12";
  if (normalized.includes("حادي عشر") || normalized.includes("الحادي عشر")) return "grade11";
  if (normalized.includes("عاشر") || normalized.includes("العاشر")) return "grade10";
  if (normalized.includes("تاسع") || normalized.includes("التاسع")) return "grade9";
  return "unknown";
}

function examViewerClassCode(committee) {
  return examClassCode(committee.grade, committee.committeeNum);
}

function examViewerDateTimeEpoch(dateValue,timeValue) {
  const d=examViewerDateKey(dateValue).split('/'),t=String(timeValue||'').split(':');
  if(d.length!==3||t.length!==2)return 0;
  const h=Number(t[0]),m=Number(t[1]);
  if(!Number.isInteger(h)||!Number.isInteger(m)||h<0||h>23||m<0||m>59)return 0;
  const stamp=Date.parse(d[0]+'-'+d[1].padStart(2,'0')+'-'+d[2].padStart(2,'0')+'T'+String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':00+04:00');
  return Number.isFinite(stamp)?stamp:0;
}
function formatExamViewerCountdown(ms) {
  const t=Math.max(0,Math.floor(ms/1000)),h=Math.floor(t/3600),m=Math.floor((t%3600)/60),s=t%60;
  return [h,m,s].map(v=>String(v).padStart(2,'0')).join(':');
}
let examViewerAudioEnabled=false,examViewerAudioContext=null,examViewerTimerLastNow=Date.now();
const examViewerRungSessions=new Set();
function playExamViewerEndTone() {
  if(!examViewerAudioEnabled||!examViewerAudioContext)return;
  const ctx=examViewerAudioContext,base=ctx.currentTime+.02;
  [880,660,880].forEach(function(freq,i){
    const osc=ctx.createOscillator(),gain=ctx.createGain(),at=base+i*.32;
    osc.type='sine';osc.frequency.setValueAtTime(freq,at);
    gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime(.18,at+.025);gain.gain.exponentialRampToValueAtTime(.0001,at+.24);
    osc.connect(gain);gain.connect(ctx.destination);osc.start(at);osc.stop(at+.26);
  });
}
function getExamViewerTodaySessions(stageFilter = examViewerGradeFilter) {
  const todayKey = examViewerTodayKey(0);
  const sessions = new Map();
  (state.examSchedule || []).forEach(function (exam) {
    if (examViewerDateKey(exam.date) !== todayKey) return;
    if (stageFilter !== "all" && exam.stageId !== stageFilter) return;
    const stage = (state.examStages || []).find(item => item.id === exam.stageId);
    const key = [exam.stageId || exam.grade || "", exam.id || "", exam.date, exam.start, exam.end].join("|");
    if (!sessions.has(key)) sessions.set(key, {
      key,
      date: exam.date,
      start: exam.start,
      end: exam.end,
      startAt: examViewerDateTimeEpoch(exam.date, exam.start),
      endAt: examViewerDateTimeEpoch(exam.date, exam.end),
      stageId: exam.stageId || "",
      stageTitle: stage
        ? ({ grade9: "صف التاسع", grade10: "صف العاشر", grade11: "صف الحادي عشر", grade12: "صف الثاني عشر" }[stage.id] || stage.label)
        : (exam.grade || "الاختبار"),
      subjects: new Set()
    });
    const session = sessions.get(key);
    [exam.subject, ...(Array.isArray(exam.subjKeys) ? exam.subjKeys : [])]
      .filter(Boolean).forEach(subject => session.subjects.add(String(subject)));
  });
  return Array.from(sessions.values()).sort((a, b) => (a.startAt || 0) - (b.startAt || 0));
}

function renderExamViewerTimerPanel(sessions) {
  if (!sessions.length) return "";
  const cards = sessions.map(function (session) {
    const subjectLabel = session.subjects.size === 1
      ? Array.from(session.subjects)[0]
      : (session.subjects.size > 1 ? "اختبارات متعددة" : "الاختبار");
    return '<article class="exam-viewer-timer" data-countdown-timer data-countdown-key="' +
      SecurityUtils.escapeHtml(session.key) + '" data-grade-tone="' +
      SecurityUtils.escapeHtml(session.stageId || "custom") + '" data-start-at="' +
      String(session.startAt || 0) + '" data-end-at="' + String(session.endAt || 0) + '">' +
      '<div class="exam-viewer-timer-meta"><span>' +
      SecurityUtils.escapeHtml(session.stageTitle + " • " + subjectLabel) +
      '</span><b>' + SecurityUtils.escapeHtml(session.start || "--:--") + " – " +
      SecurityUtils.escapeHtml(session.end || "--:--") + '</b></div>' +
      '<div class="exam-viewer-timer-main"><svg class="exam-viewer-gauge" viewBox="0 0 56 56" aria-hidden="true">' +
      '<circle class="exam-viewer-gauge-track" cx="28" cy="28" r="24"></circle>' +
      '<circle class="exam-viewer-gauge-value" cx="28" cy="28" r="24" data-countdown-ring></circle>' +
      '</svg><span data-countdown-state>لم يبدأ بعد</span></div>' +
      '<div class="exam-viewer-progress"><i data-countdown-progress></i></div></article>';
  }).join("");
  return '<section class="exam-viewer-today-timers" aria-label="مواعيد اختبارات اليوم">' +
    '<header><div><h3>مواعيد اختبارات اليوم</h3><p>المؤقتات بتوقيت مسقط</p></div>' +
    '<span>' + sessions.length + ' فترة اختبار</span></header>' +
    '<div class="exam-viewer-timer-stack">' + cards + '</div></section>';
}

function updateExamViewerTimers() {
  const now = Date.now();
  const sessions = new Map(getExamViewerTodaySessions("all").map(session => [session.key, session]));
  sessions.forEach(function (session) {
    if (session.endAt && examViewerTimerLastNow < session.endAt && now >= session.endAt &&
        !examViewerRungSessions.has(session.key)) {
      examViewerRungSessions.add(session.key);
      playExamViewerEndTone();
    }
  });
  document.querySelectorAll('#exam-viewer-list [data-countdown-timer]').forEach(function (element) {
    const start = Number(element.dataset.startAt);
    const end = Number(element.dataset.endAt);
    const label = element.querySelector('[data-countdown-state]');
    const ring = element.querySelector('[data-countdown-ring]');
    const progress = element.querySelector('[data-countdown-progress]');
    if (!start || !end || end <= start || !label) return;
    let percent = 0;
    if (now < start) {
      label.textContent = 'لم يبدأ بعد';
      element.dataset.timerState = 'upcoming';
    } else if (now < end) {
      percent = Math.max(0, Math.min(100, ((now - start) / (end - start)) * 100));
      label.textContent = 'الاختبار جارٍ';
      element.dataset.timerState = 'running';
    } else {
      percent = 100;
      label.textContent = 'انتهى الاختبار';
      element.dataset.timerState = 'finished';
    }
    if (ring) ring.style.strokeDashoffset = String(150.8 - (150.8 * percent / 100));
    if (progress) progress.style.width = percent + '%';
    element.setAttribute('aria-label', label.textContent + ' • ' + Math.round(percent) + '%');
  });
  examViewerTimerLastNow = now;
}

function getExamViewerRecords() {
  const assignedByUid = new Map((state.assignments || []).map(function (item) { return [item.uid, item]; }));
  // The viewer is schedule-first, not allocation-first: every active committee
  // must remain visible before distribution and while seats are vacant. This
  // preserves the three grade columns and lets managers/teachers see the actual
  // scheduled subjects and times without pretending that monitors are assigned.
  return getActiveCommittees().map(function (scheduled) {
    const assignment = assignedByUid.get(scheduled.uid);
    const stageId = scheduled.stageId || examViewerGradeKey(scheduled.grade);
    const stage = (state.examStages || []).find(item => item.id === stageId);
    return {
      ...scheduled,
      stageId: stageId === "unknown" ? scheduled.stageId : stageId,
      grade: stage?.label || scheduled.grade,
      inv1: assignment && assignment.inv1 ? assignment.inv1 : null,
      inv2: assignment && assignment.inv2 ? assignment.inv2 : null,
      dashboardManualOverride: assignment?.dashboardManualOverride || null,
      requiredMonitorCount: assignment?.dashboardManualOverride?.requiredMonitorCount === 1 ||
        assignment?.dashboardManualOverride?.requiredMonitorCount === 2
        ? assignment.dashboardManualOverride.requiredMonitorCount : getRequiredMonitorCount(scheduled)
    };
  });
}

function normalizeExamViewerSearchText(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase("ar")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

function getExamViewerFilteredRecords() {
  let records = getExamViewerRecords();
  if (examViewerGradeFilter !== "all") {
    records = records.filter(function (item) { return examViewerGradeKey(item.stageId || item.grade) === examViewerGradeFilter; });
  }
  if (examViewerDateFilter === "today") {
    const key = examViewerTodayKey(0);
    records = records.filter(function (item) { return examViewerDateKey(item.date) === key; });
  } else if (examViewerDateFilter === "tomorrow") {
    const key = examViewerTodayKey(1);
    records = records.filter(function (item) { return examViewerDateKey(item.date) === key; });
  } else if (examViewerDateFilter === "range") {
    if (!examViewerDateFrom || !examViewerDateTo) return [];
    const rangeBounds = [examViewerDateFrom, examViewerDateTo].sort();
    records = records.filter(function (item) {
      const key = examViewerDateKey(item.date);
      return key >= rangeBounds[0] && key <= rangeBounds[1];
    });
  }
  const query = normalizeExamViewerSearchText(examViewerSearchQuery);
  if (query) {
    records = records.filter(function (item) {
      const searchable = normalizeExamViewerSearchText([
        item.subject,
        item.inv1 && item.inv1.name,
        item.inv2 && item.inv2.name,
        item.committeeLabel,
        item.classLabel,
        item.committeeNum,
        item.grade
      ].filter(Boolean).join(" "));
      return searchable.includes(query);
    });
  }
  return records.sort(function (a, b) {
    const dateOrder = examViewerDateKey(a.date).localeCompare(examViewerDateKey(b.date));
    if (dateOrder) return dateOrder;
    const gradeRank = function (item) {
      const stage = (state.examStages || []).find(definition => definition.label === item.grade);
      return stage ? Number(stage.sortOrder || 0) : 999;
    };
    return gradeRank(a) - gradeRank(b) ||
      a.committeeNum - b.committeeNum ||
      (a.startMin || 0) - (b.startMin || 0);
  });
}

function examViewerDisplayDate(value) {
  const parts = examViewerDateKey(value).split("/");
  if (parts.length !== 3) return String(value || "");
  return parts[2].padStart(2, "0") + "/" + parts[1].padStart(2, "0") + "/" + parts[0];
}

function examViewerDayOrdinal(index) {
  const labels = ["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس", "السابع", "الثامن", "التاسع"];
  return labels[index] || String(index + 1);
}

function renderExamViewerCommitteeCard(item, gradeTone) {
  const committeeDisplayLabel = "لجنة رقم " + String(item.committeeNum);
  const classMarkup = examClassCodeMarkup(item.grade, item.committeeNum);
  const subject = SecurityUtils.escapeHtml(item.subject || "المادة غير محددة");
  const inv1 = SecurityUtils.escapeHtml(item.inv1 && item.inv1.name ? item.inv1.name : "لم يُعيّن بعد");
  const inv2 = SecurityUtils.escapeHtml(item.requiredMonitorCount === 1
    ? "غير مطلوب" : (item.inv2 && item.inv2.name ? item.inv2.name : "لم يُعيّن بعد"));
  const aria = committeeDisplayLabel + "، " + String(item.subject || "") +
    "، المراقب الأول " + (item.inv1?.name || "غير محدد") +
    "، المراقب الثاني " + (item.requiredMonitorCount === 1 ? "غير مطلوب" : (item.inv2?.name || "غير محدد")) + "، فتح التفاصيل";
  return '<button type="button" data-view-committee="' + SecurityUtils.escapeHtml(item.uid) +
    '" data-grade-tone="' + SecurityUtils.escapeHtml(gradeTone || "custom") +
    '" aria-label="' + SecurityUtils.escapeHtml(aria) + '"' +
    ' class="exam-viewer-card glass-light rounded-2xl p-4 w-full border border-white/60 shadow-sm">' +
      '<span class="exam-viewer-card-accent" aria-hidden="true"></span>' +
      '<div class="exam-viewer-card-top"><div class="exam-viewer-committee-heading">' +
        '<span class="exam-viewer-card-title">' + SecurityUtils.escapeHtml(committeeDisplayLabel) + '</span>' +
        '<span class="exam-viewer-class-code">' + classMarkup + '</span>' +
      '</div></div>' +
      '<div class="exam-viewer-subject-block">' +
        '<span class="exam-viewer-field-label">مادة الاختبار</span>' +
        '<strong class="exam-viewer-subject">' + subject + '</strong>' +
        '<span class="exam-viewer-exam-time" dir="ltr">' +
          SecurityUtils.escapeHtml(item.start || "--:--") + ' – ' + SecurityUtils.escapeHtml(item.end || "--:--") +
        '</span>' +
      '</div>' +
      '<div class="exam-viewer-observer-pair" aria-label="المراقبان المعيّنان">' +
        '<span class="exam-viewer-observer-chip"><small>المراقب الأول</small><b>' + inv1 + '</b></span>' +
        '<span class="exam-viewer-observer-chip"><small>المراقب الثاني</small><b>' + inv2 + '</b></span>' +
      '</div>' +
      '<div class="exam-viewer-card-footer"><span class="exam-viewer-open-details">فتح التفاصيل <span aria-hidden="true">←</span></span></div>' +
    '</button>';
}

function initializeExamViewerDateRange() {
  const scheduledDates = getExamViewerRecords()
    .map(function (item) { return examViewerDateKey(item.date); })
    .filter(Boolean)
    .sort();
  const firstExamDate = scheduledDates[0] || examViewerTodayKey(0);
  const today = examViewerTodayKey(0);
  if (!examViewerDateFrom) examViewerDateFrom = firstExamDate;
  if (!examViewerDateTo) examViewerDateTo = today;
  const fromInput = document.getElementById("exam-viewer-date-from");
  const toInput = document.getElementById("exam-viewer-date-to");
  if (fromInput && !fromInput.value) fromInput.value = examViewerDateFrom.replace(/\//g, "-");
  if (toInput && !toInput.value) toInput.value = examViewerDateTo.replace(/\//g, "-");
}

function renderExamViewer() {
  if (typeof renderCommandTimeline === "function") {
    renderCommandTimeline(getActiveCommittees());
  }
  const list = document.getElementById("exam-viewer-list");
  const empty = document.getElementById("exam-viewer-empty");
  const count = document.getElementById("exam-viewer-count");
  const rangePanel = document.getElementById("exam-viewer-range-panel");
  const searchInput = document.getElementById("exam-viewer-search");
  const searchClear = document.getElementById("exam-viewer-search-clear");
  if (searchInput && searchInput.value !== examViewerSearchQuery) searchInput.value = examViewerSearchQuery;
  if (searchClear) searchClear.classList.toggle("hidden", !examViewerSearchQuery.trim());

  const gradeFilters = document.getElementById("exam-viewer-grade-filters");
  gradeFilters.innerHTML = '<button type="button" data-view-grade="all" aria-pressed="false" class="exam-viewer-filter">جميع الصفوف</button>' +
    state.examStages.map(function (stage) {
      const stageTitle = { grade9: "صف التاسع", grade10: "صف العاشر", grade11: "صف الحادي عشر" }[stage.id] || stage.label;
      return '<button type="button" data-view-grade="' + SecurityUtils.escapeHtml(stage.id) + '" aria-pressed="false" class="exam-viewer-filter">' +
        SecurityUtils.escapeHtml(stageTitle) + '</button>';
    }).join("");
  document.querySelectorAll("[data-view-grade]").forEach(function (button) {
    const active = button.dataset.viewGrade === examViewerGradeFilter;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  document.querySelectorAll("[data-view-date]").forEach(function (button) {
    const active = button.dataset.viewDate === examViewerDateFilter;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  rangePanel.classList.toggle("hidden", examViewerDateFilter !== "range");

  if (examViewerDateFilter === "range" &&
      (!examViewerDateFrom || !examViewerDateTo)) {
    list.innerHTML = "";
    count.textContent = examArabicCommitteeCountLabel(0);
    empty.textContent = "حدد تاريخ البداية والنهاية بشكل صحيح لعرض اللجان.";
    empty.classList.remove("hidden");
    return;
  }

  const records = getExamViewerFilteredRecords();
  count.textContent = examArabicCommitteeCountLabel(records.length);
  const allRecords = getExamViewerRecords();
  const summaryCounts = {
    total: allRecords.length,
    grade9: allRecords.filter(item => examViewerGradeKey(item.stageId || item.grade) === "grade9").length,
    grade10: allRecords.filter(item => examViewerGradeKey(item.stageId || item.grade) === "grade10").length,
    grade11: allRecords.filter(item => examViewerGradeKey(item.stageId || item.grade) === "grade11").length,
    grade12: allRecords.filter(item => examViewerGradeKey(item.stageId || item.grade) === "grade12").length
  };
  [["ev-sum-total", summaryCounts.total], ["ev-sum-g9", summaryCounts.grade9],
   ["ev-sum-g10", summaryCounts.grade10], ["ev-sum-g11", summaryCounts.grade11],
   ["ev-sum-g12", summaryCounts.grade12]].forEach(function (entry) {
    const target = document.getElementById(entry[0]);
    if (target) target.textContent = String(entry[1]);
  });
  empty.textContent = examViewerSearchQuery.trim()
    ? "لا توجد نتائج تطابق عبارة البحث ضمن الصف والفترة المحددين."
    : "لا توجد لجان ضمن الصف والفترة المحددين.";

  const todayKey = examViewerTodayKey(0);
  const showTodayTimers = !examViewerSearchQuery.trim() &&
    (examViewerDateFilter === "all" || examViewerDateFilter === "today" ||
      (examViewerDateFilter === "range" && examViewerDateFrom && examViewerDateTo &&
        examViewerDateKey(examViewerDateFrom) <= todayKey && examViewerDateKey(examViewerDateTo) >= todayKey));
  const todayTimerMarkup = showTodayTimers
    ? renderExamViewerTimerPanel(getExamViewerTodaySessions())
    : "";
  // A schedule-only timer is useful even when no committee has a complete,
  // approved pair of monitors. Do not pair it with a misleading empty/ vacancy
  // message, and never surface the unstaffed committee itself.
  empty.classList.toggle("hidden", records.length > 0 || Boolean(todayTimerMarkup));

  if (!records.length) {
    list.innerHTML = todayTimerMarkup;
    return;
  }

  const byDate = new Map();
  records.forEach(function (item) {
    const key = examViewerDateKey(item.date);
    if (!byDate.has(key)) byDate.set(key, { date: item.date, day: item.day, records: [] });
    byDate.get(key).records.push(item);
  });

  list.innerHTML = todayTimerMarkup + Array.from(byDate.values()).map(function (dayGroup, dayIndex) {
    const gradeDefinitions = state.examStages.map(function (stage) {
    const titleByStage = { grade9: "لجان صف التاسع", grade10: "لجان صف العاشر", grade11: "لجان صف الحادي عشر", grade12: "لجان صف الثاني عشر" };
      const iconsByStage = { grade9: "🌿", grade10: "🔷", grade11: "✦", grade12: "◆" };
      return {
        grade: stage.label,
        key: stage.id,
        title: titleByStage[stage.id] || ("لجان " + stage.label),
        tone: stage.id,
        icon: iconsByStage[stage.id] || "◆"
      };
  });
  const visibleGradeDefinitions = examViewerGradeFilter === "all"
    ? gradeDefinitions
    : gradeDefinitions.filter(function (grade) { return grade.key === examViewerGradeFilter; });
  const gradeSections = visibleGradeDefinitions.map(function (grade) {
    const gradeRecords = dayGroup.records.filter(function (item) {
      return examViewerGradeKey(item.stageId || item.grade) === grade.key;
    });
    const cards = gradeRecords.map(function (item) {
      return renderExamViewerCommitteeCard(item, grade.tone);
    }).join("");
    const cardsContent = gradeRecords.length
      ? '<div class="grid grid-cols-1 gap-3">' + cards + '</div>'
      : '<div class="rounded-xl border border-dashed border-slate-300 bg-white/65 px-3 py-6 text-center text-sm font-bold text-slate-500">لا توجد لجان لهذا الصف في هذا اليوم</div>';

    return '<section class="exam-viewer-grade-section" data-view-grade-section="' + grade.key + '" data-grade-tone="' + grade.tone + '">' +
      '<header class="exam-viewer-grade-heading"><div class="exam-viewer-grade-heading-main">' +
        '<h4 class="exam-viewer-grade-title"><span class="exam-viewer-grade-icon" aria-hidden="true">' + grade.icon + '</span>' + grade.title + '</h4>' +
        '<span class="exam-viewer-grade-count">' + SecurityUtils.escapeHtml(examArabicCommitteeCountLabel(gradeRecords.length)) + '</span></div>' +
      '</header>' + cardsContent + '</section>';
  }).join("");

    return '<section class="exam-viewer-day-group" data-view-day="' + SecurityUtils.escapeHtml(examViewerDateKey(dayGroup.date)) + '">' +
      '<header class="exam-viewer-day-heading">' +
        '<div class="exam-viewer-day-heading-main">' +
          '<span class="exam-viewer-day-index"><small>اليوم</small><b>' + examViewerDayOrdinal(dayIndex) + '</b></span>' +
          '<div class="min-w-0">' +
            '<h3 class="exam-viewer-day-title">' + SecurityUtils.escapeHtml(dayGroup.day || "يوم الاختبار") + '</h3>' +
            '<p class="exam-viewer-day-date"><span>التاريخ</span><bdi dir="ltr">' +
              SecurityUtils.escapeHtml(examViewerDisplayDate(dayGroup.date)) +
            '</bdi></p>' +
          '</div>' +
        '</div>' +
        '<span class="exam-viewer-day-count">' + SecurityUtils.escapeHtml(examArabicCommitteeCountLabel(dayGroup.records.length)) + ' في هذا اليوم</span>' +
      '</header>' +
      '<div class="exam-viewer-grade-columns">' + gradeSections + '</div>' +
    '</section>';
  }).join("");
}

function openExamViewerCommittee(uid) {
  const item = getExamViewerRecords().find(function (record) { return record.uid === uid; });
  if (!item) return;
  const dateLabel = ExamConfig.EXAM_DATES_LABELS[item.date] || (item.day + " " + item.date);
  document.getElementById("exam-viewer-modal-committee").innerHTML = "لجنة رقم " + SecurityUtils.escapeHtml(String(item.committeeNum)) + ' ' + examClassCodeMarkup(item.grade, item.committeeNum);
  document.getElementById("exam-viewer-modal-title").textContent = "تفاصيل لجنة الاختبار";
  document.getElementById("exam-viewer-modal-subject").textContent = item.subject;
  document.getElementById("exam-viewer-modal-meta").textContent =
    dateLabel + " • " + item.start + " – " + item.end + " • المدة " + item.hours + " ساعة";
  document.getElementById("exam-viewer-modal-inv1").textContent =
    item.inv1 && item.inv1.name ? item.inv1.name : "لم يُعيّن بعد";
  document.getElementById("exam-viewer-modal-inv2").textContent =
    item.requiredMonitorCount === 1 ? "غير مطلوب" :
      (item.inv2 && item.inv2.name ? item.inv2.name : "لم يُعيّن بعد");
  const modalInv1Meta = document.getElementById("exam-viewer-modal-inv1-meta");
  const modalInv2Meta = document.getElementById("exam-viewer-modal-inv2-meta");
  if (modalInv1Meta) modalInv1Meta.textContent = item.inv1?.subject || item.inv1?.specialty || "";
  if (modalInv2Meta) modalInv2Meta.textContent = item.inv2?.subject || item.inv2?.specialty || "";
  document.getElementById("exam-viewer-modal-status").textContent = state.distributionDirty
    ? "التوزيع الحالي يحتاج إلى مراجعة واعتماد من لوحة التحكم."
    : "للاطلاع فقط؛ تعديل أسماء المراقبين وتوزيع اللجان متاحان من لوحة التحكم.";
  document.getElementById("exam-viewer-modal").classList.remove("hidden");
}

function setupExamViewer() {
  const root = document.getElementById("exam-viewer-root");
  if (!root || root.dataset.initialized === "true") return;
  root.dataset.initialized = "true";

  document.getElementById("exam-viewer-grade-filters").addEventListener("click", function (event) {
    const button = event.target.closest("[data-view-grade]");
    if (!button) return;
    examViewerGradeFilter = button.dataset.viewGrade;
    renderExamViewer();
  });

  const searchInput = document.getElementById("exam-viewer-search");
  const searchClear = document.getElementById("exam-viewer-search-clear");
  searchInput.addEventListener("input", function () {
    examViewerSearchQuery = searchInput.value;
    renderExamViewer();
  });
  searchClear.addEventListener("click", function () {
    examViewerSearchQuery = "";
    searchInput.value = "";
    renderExamViewer();
    searchInput.focus();
  });

  initializeExamViewerDateRange();
  const rangeInputs = [
    document.getElementById("exam-viewer-date-from"),
    document.getElementById("exam-viewer-date-to")
  ].filter(Boolean);
  rangeInputs.forEach(function (input) {
    input.addEventListener("click", function () {
      if (typeof input.showPicker === "function") {
        try { input.showPicker(); } catch (_) {}
      }
    });
  });

  document.getElementById("exam-viewer-date-filters").addEventListener("click", function (event) {
    const button = event.target.closest("[data-view-date]");
    if (!button) return;
    if (button.dataset.viewDate === "range") initializeExamViewerDateRange();
    examViewerDateFilter = button.dataset.viewDate;
    renderExamViewer();
  });

  document.getElementById("exam-viewer-apply-range").addEventListener("click", function () {
    examViewerDateFrom = examViewerDateKey(document.getElementById("exam-viewer-date-from").value);
    examViewerDateTo = examViewerDateKey(document.getElementById("exam-viewer-date-to").value);
    examViewerDateFilter = "range";
    renderExamViewer();
  });

  document.getElementById("exam-viewer-list").addEventListener("click", function (event) {
    const card = event.target.closest("[data-view-committee]");
    if (card) openExamViewerCommittee(card.dataset.viewCommittee);
  });

  document.getElementById("exam-viewer-modal-close").addEventListener("click", function () {
    document.getElementById("exam-viewer-modal").classList.add("hidden");
  });
  document.getElementById("exam-viewer-modal").addEventListener("click", function (event) {
    if (event.target.id === "exam-viewer-modal") {
      document.getElementById("exam-viewer-modal").classList.add("hidden");
    }
  });

  document.getElementById("cmd-live-days")?.addEventListener("click", function (event) {
    const button = event.target.closest("[data-live-date]");
    if (!button) return;
    activeCommandTimelineDate = commandTimelineDateKey(button.dataset.liveDate);
    renderCommandTimeline(getActiveCommittees());
  });
  document.getElementById("cmd-live-lanes")?.addEventListener("click", function (event) {
    const button = event.target.closest("[data-live-slot]");
    if (!button) return;
    openCommandTimelineSlot(commandTimelineSlots.get(button.dataset.liveSlot));
  });
  document.getElementById("cmd-live-slot-close")?.addEventListener("click", function () {
    document.getElementById("cmd-live-slot-modal")?.classList.add("hidden");
  });
  document.getElementById("cmd-live-slot-modal")?.addEventListener("click", function (event) {
    if (event.target.id === "cmd-live-slot-modal") {
      event.currentTarget.classList.add("hidden");
      return;
    }
    const manageButton = event.target.closest("[data-timeline-manage-committee]");
    if (manageButton) {
      if (typeof examCloudAccess === "undefined" || examCloudAccess?.canManage !== true ||
          (typeof EXAM_COMMITTEES_VIEWER_MODE !== "undefined" && EXAM_COMMITTEES_VIEWER_MODE === true)) {
        showToast("إدارة اللجنة متاحة للمخولين فقط.", "warning");
        return;
      }
      document.getElementById("cmd-live-slot-modal")?.classList.add("hidden");
      if (typeof openCommitteeModal === "function") {
        openCommitteeModal(manageButton.dataset.timelineManageCommittee, "dashboard");
      } else {
        showToast("تعذر فتح إدارة اللجنة؛ أعد تحميل غرفة العمليات.", "warning");
      }
      return;
    }
    const button = event.target.closest("[data-timeline-open-committee]");
    if (!button) return;
    document.getElementById("cmd-live-slot-modal")?.classList.add("hidden");
    openExamViewerCommittee(button.dataset.timelineOpenCommittee);
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") document.getElementById("cmd-live-slot-modal")?.classList.add("hidden");
  });
  const viewerThemeToggle = document.getElementById("exam-viewer-theme-toggle");
  if (viewerThemeToggle) {
    const syncViewerThemeToggle = function () {
      const isLight = document.body.classList.contains("theme-light");
      viewerThemeToggle.textContent = isLight ? "🌙" : "☀️";
      viewerThemeToggle.setAttribute("aria-pressed", String(isLight));
      viewerThemeToggle.setAttribute("aria-label", isLight
        ? "التبديل إلى الوضع الليلي" : "التبديل إلى الوضع النهاري");
    };
    viewerThemeToggle.addEventListener("click", function () {
      applyTheme(document.body.classList.contains("theme-light") ? "dark" : "light");
      syncViewerThemeToggle();
    });
    syncViewerThemeToggle();
  }
  const audioToggle=document.getElementById('exam-viewer-audio-toggle');
  audioToggle?.addEventListener('click',async function(){
    if(examViewerAudioEnabled){examViewerAudioEnabled=false;audioToggle.setAttribute('aria-pressed','false');audioToggle.textContent='♫ تفعيل التنبيه الصوتي';audioToggle.classList.remove('is-enabled');return;}
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!AC){audioToggle.textContent='الصوت غير مدعوم';return;}
    try{examViewerAudioContext=examViewerAudioContext||new AC();await examViewerAudioContext.resume();examViewerAudioEnabled=true;audioToggle.setAttribute('aria-pressed','true');audioToggle.textContent='♫ التنبيه الصوتي مفعّل';audioToggle.classList.add('is-enabled');}
    catch(_){audioToggle.textContent='تعذر تفعيل الصوت';}
  });
  renderExamViewer();
  updateExamViewerTimers();
  window.setInterval(updateExamViewerTimers,1000);
}
