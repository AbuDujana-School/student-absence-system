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

function examViewerGradeKey(grade) {
  const stage = (state.examStages || []).find(item => item.label === grade);
  return stage ? stage.id : "unknown";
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
function updateExamViewerTimers() {
  const now=Date.now(),before=examViewerTimerLastNow,sessions=new Map();
  getExamViewerRecords().forEach(function(r){
    const key=[r.examId||r.uid,r.date,r.start,r.end].join('|');
    if(!sessions.has(key))sessions.set(key,{key,end:examViewerDateTimeEpoch(r.date,r.end)});
  });
  sessions.forEach(function(s){
    if(s.end&&before<s.end&&now>=s.end&&!examViewerRungSessions.has(s.key)){examViewerRungSessions.add(s.key);playExamViewerEndTone();}
  });
  document.querySelectorAll('#exam-viewer-list [data-countdown-timer]').forEach(function(el){
    const start=Number(el.dataset.startAt),end=Number(el.dataset.endAt),label=el.querySelector('[data-countdown-state]'),clock=el.querySelector('[data-countdown-clock]');
    if(!start||!end||end<=start||!label||!clock)return;
    if(now<start){label.textContent='يبدأ الاختبار بعد';clock.textContent=formatExamViewerCountdown(start-now);el.dataset.timerState='upcoming';}
    else if(now<end){label.textContent='الاختبار جارٍ • الوقت المتبقي';clock.textContent=formatExamViewerCountdown(end-now);el.dataset.timerState='running';}
    else{label.textContent='انتهى وقت الاختبار';clock.textContent='00:00:00';el.dataset.timerState='finished';}
  });
  examViewerTimerLastNow=now;
}

function getExamViewerRecords() {
  const assignedByUid = new Map((state.assignments || []).map(function (item) { return [item.uid, item]; }));
  return getActiveCommittees().map(function (scheduled) {
    const assignment = assignedByUid.get(scheduled.uid);
    return {
      ...scheduled,
      inv1: assignment && assignment.inv1 ? assignment.inv1 : null,
      inv2: assignment && assignment.inv2 ? assignment.inv2 : null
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
    records = records.filter(function (item) { return examViewerGradeKey(item.grade) === examViewerGradeFilter; });
  }
  if (examViewerDateFilter === "today") {
    const key = examViewerTodayKey(0);
    records = records.filter(function (item) { return examViewerDateKey(item.date) === key; });
  } else if (examViewerDateFilter === "tomorrow") {
    const key = examViewerTodayKey(1);
    records = records.filter(function (item) { return examViewerDateKey(item.date) === key; });
  } else if (examViewerDateFilter === "range") {
    if (!examViewerDateFrom || !examViewerDateTo || examViewerDateFrom > examViewerDateTo) return [];
    records = records.filter(function (item) {
      const key = examViewerDateKey(item.date);
      return key >= examViewerDateFrom && key <= examViewerDateTo;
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
  const classCode = examViewerClassCode(item);
  const assignedCount = (item.inv1 ? 1 : 0) + (item.inv2 ? 1 : 0);
  const committeeLabel = String(item.committeeLabel || ("لجنة رقم " + item.committeeNum));
  const committeeDisplayLabel = committeeLabel.replace(/^لجنة\s+(\d+)/, "لجنة رقم $1");
  const validation = state.lastValidation || {};
  const violations = Array.isArray(validation.violations) ? validation.violations : [];
  const requiresReview = Array.isArray(validation.requiresReview) ? validation.requiresReview : [];
  const hasCommitteeViolation = violations.some(function (message) {
    return String(message || "").includes(committeeLabel);
  });
  const hasCommitteeReview = requiresReview.some(function (message) {
    return String(message || "").includes(committeeLabel);
  });
  const hasGlobalValidationIssues = violations.length > 0 || requiresReview.length > 0;
  let approvalState = "review";
  let approvalLabel = "الاعتماد العام يحتاج مراجعة";
  if (state.distributionDirty) {
    approvalState = "stale";
    approvalLabel = "التوزيع يحتاج إعادة اعتماد";
  } else if (assignedCount < 2) {
    approvalState = "missing";
    approvalLabel = "مقاعد المراقبة ناقصة";
  } else if (hasCommitteeViolation) {
    approvalState = "blocked";
    approvalLabel = "مخالفة تمنع الاعتماد";
  } else if (hasCommitteeReview) {
    approvalState = "review";
    approvalLabel = "بيانات المراقبين تحتاج تأكيداً";
  } else if (!hasGlobalValidationIssues && validation.ok === true) {
    approvalState = "ready";
    approvalLabel = "مكتملة وجاهزة";
  }

  const seatMarkup = [item.inv1, item.inv2].map(function (observer, index) {
    const assigned = !!observer;
    const seatName = index === 0 ? "المراقب الأول" : "المراقب الثاني";
    return '<span class="exam-seat-dot' + (assigned ? ' is-assigned' : '') +
      '" role="img" aria-label="' + seatName + (assigned ? ' معيّن' : ' شاغر') +
      '" title="' + seatName + (assigned ? ' معيّن' : ' شاغر') + '"></span>';
  }).join("");

  return '<button type="button" data-view-committee="' + SecurityUtils.escapeHtml(item.uid) +
    '" data-grade-tone="' + SecurityUtils.escapeHtml(gradeTone || "custom") +
    '" aria-label="' + SecurityUtils.escapeHtml(committeeDisplayLabel + "، " + String(item.subject || "") +
      "، " + assignedCount + " من 2 مراقبين، " + approvalLabel + "، فتح التفاصيل") + '"' +
    ' class="exam-viewer-card glass-light rounded-2xl p-4 w-full border border-white/60 shadow-sm">' +
      '<span class="exam-viewer-card-accent" aria-hidden="true"></span>' +
      '<div class="exam-viewer-card-top">' +
        '<div class="exam-viewer-committee-heading">' +
          '<span class="exam-viewer-card-title">' + SecurityUtils.escapeHtml(committeeDisplayLabel) + '</span>' +
          '<bdi dir="ltr" class="exam-viewer-class-code">(' + SecurityUtils.escapeHtml(classCode) + ')</bdi>' +
        '</div>' +
      '</div>' +
      '<div class="exam-viewer-subject-block">' +
        '<span class="exam-viewer-field-label">مادة الاختبار</span>' +
        '<strong class="exam-viewer-subject">' + SecurityUtils.escapeHtml(item.subject || "المادة غير محددة") + '</strong>' +
        '<span class="exam-viewer-exam-time" dir="ltr">' +
          SecurityUtils.escapeHtml(item.start || "--:--") + ' – ' + SecurityUtils.escapeHtml(item.end || "--:--") +
        '</span>' +
      '</div>' +
      '<div class="exam-viewer-seat-row">' +
        '<div class="exam-viewer-seat-label"><span>مقاعد المراقبة</span><strong>' +
          assignedCount + ' من 2</strong></div>' +
        '<div class="exam-viewer-seats" role="group" aria-label="مقاعد المراقبة: ' + assignedCount + ' من 2">' +
          seatMarkup +
        '</div>' +
      '</div>' +
      '<div class="exam-viewer-card-footer">' +
        '<span class="exam-viewer-approval" data-approval-state="' + approvalState + '">' +
          '<span class="exam-viewer-approval-mark" aria-hidden="true"></span>' +
          SecurityUtils.escapeHtml(approvalLabel) +
        '</span>' +
        '<span class="exam-viewer-open-details">فتح التفاصيل <span aria-hidden="true">←</span></span>' +
      '</div>' +
    '</button>';
}

function renderExamViewer() {
  const list = document.getElementById("exam-viewer-list");
  const empty = document.getElementById("exam-viewer-empty");
  const count = document.getElementById("exam-viewer-count");
  const rangePanel = document.getElementById("exam-viewer-range-panel");
  const searchInput = document.getElementById("exam-viewer-search");
  const searchClear = document.getElementById("exam-viewer-search-clear");
  if (searchInput && searchInput.value !== examViewerSearchQuery) searchInput.value = examViewerSearchQuery;
  if (searchClear) searchClear.classList.toggle("hidden", !examViewerSearchQuery.trim());

  const gradeFilters = document.getElementById("exam-viewer-grade-filters");
  gradeFilters.innerHTML = '<button type="button" data-view-grade="all" aria-pressed="false" class="exam-viewer-filter">جميع المراحل</button>' +
    state.examStages.map(function (stage) {
      return '<button type="button" data-view-grade="' + SecurityUtils.escapeHtml(stage.id) + '" aria-pressed="false" class="exam-viewer-filter">' +
        SecurityUtils.escapeHtml(stage.label) + '</button>';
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
      (!examViewerDateFrom || !examViewerDateTo || examViewerDateFrom > examViewerDateTo)) {
    list.innerHTML = "";
    count.textContent = "0 لجنة";
    empty.textContent = "حدد تاريخ البداية والنهاية بشكل صحيح لعرض اللجان.";
    empty.classList.remove("hidden");
    return;
  }

  const records = getExamViewerFilteredRecords();
  count.textContent = records.length + " لجنة";
  empty.classList.toggle("hidden", records.length > 0);
  empty.textContent = examViewerSearchQuery.trim()
    ? "لا توجد نتائج تطابق عبارة البحث ضمن الصف والفترة المحددين."
    : "لا توجد لجان ضمن الصف والفترة المحددين.";

  if (!records.length) {
    list.innerHTML = "";
    return;
  }

  const byDate = new Map();
  records.forEach(function (item) {
    const key = examViewerDateKey(item.date);
    if (!byDate.has(key)) byDate.set(key, { date: item.date, day: item.day, records: [] });
    byDate.get(key).records.push(item);
  });

  list.innerHTML = Array.from(byDate.values()).map(function (dayGroup, dayIndex) {
    const gradeDefinitions = state.examStages.map(function (stage) {
    return { grade: stage.label, key: stage.id, title: "لجان " + stage.label, tone: stage.tone || "custom" };
  });
  const visibleGradeDefinitions = examViewerGradeFilter === "all"
    ? gradeDefinitions
    : gradeDefinitions.filter(function (grade) { return grade.key === examViewerGradeFilter; });
  const gradeSections = visibleGradeDefinitions.map(function (grade) {
    const gradeRecords = dayGroup.records.filter(function (item) {
      return item.grade === grade.grade;
    });
    const cards = gradeRecords.map(function (item) {
      return renderExamViewerCommitteeCard(item, grade.tone);
    }).join("");
    const cardsContent = gradeRecords.length
      ? '<div class="grid grid-cols-1 gap-3">' + cards + '</div>'
      : '<div class="rounded-xl border border-dashed border-slate-300 bg-white/65 px-3 py-6 text-center text-sm font-bold text-slate-500">لا توجد لجان لهذا الصف في هذا اليوم</div>';
    const timerSessions = new Map();
    gradeRecords.forEach(function(item) {
      const sessionKey = [item.examId || item.uid, item.date, item.start, item.end].join('|');
      if (!timerSessions.has(sessionKey)) timerSessions.set(sessionKey, {
        key:sessionKey, date:item.date, start:item.start, end:item.end,
        startAt:examViewerDateTimeEpoch(item.date,item.start), endAt:examViewerDateTimeEpoch(item.date,item.end), subjects:new Set()
      });
      if (item.subject) timerSessions.get(sessionKey).subjects.add(item.subject);
    });
    const timersMarkup = Array.from(timerSessions.values()).sort((a,b)=>(a.startAt||0)-(b.startAt||0)).map(function(session) {
      const subjectLabel = session.subjects.size===1 ? Array.from(session.subjects)[0] : (session.subjects.size>1 ? 'اختبارات متعددة' : 'الاختبار');
      return '<div class="exam-viewer-timer" data-countdown-timer data-countdown-key="' + SecurityUtils.escapeHtml(session.key) + '" data-start-at="' + String(session.startAt||0) + '" data-end-at="' + String(session.endAt||0) + '">' +
        '<div class="exam-viewer-timer-meta"><span>' + SecurityUtils.escapeHtml(subjectLabel) + '</span><b>' + SecurityUtils.escapeHtml(session.start) + ' – ' + SecurityUtils.escapeHtml(session.end) + '</b></div>' +
        '<div class="exam-viewer-timer-main"><span data-countdown-state>موعد الاختبار</span><strong data-countdown-clock>--:--:--</strong></div></div>';
    }).join('');
    return '<section class="exam-viewer-grade-section" data-view-grade-section="' + grade.key + '" data-grade-tone="' + grade.tone + '">' +
      '<header class="exam-viewer-grade-heading"><div class="exam-viewer-grade-heading-main">' +
        '<h4 class="exam-viewer-grade-title"><span class="exam-viewer-grade-dot"></span>' + grade.title + '</h4>' +
        '<span class="exam-viewer-grade-count">' + gradeRecords.length + ' لجنة</span></div>' +
        (timersMarkup ? '<div class="exam-viewer-timer-stack">' + timersMarkup + '</div>' : '') +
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
        '<span class="exam-viewer-day-count">' + dayGroup.records.length + ' لجنة في هذا اليوم</span>' +
      '</header>' +
      '<div class="exam-viewer-grade-columns">' + gradeSections + '</div>' +
    '</section>';
  }).join("");
}

function openExamViewerCommittee(uid) {
  const item = getExamViewerRecords().find(function (record) { return record.uid === uid; });
  if (!item) return;
  const dateLabel = ExamConfig.EXAM_DATES_LABELS[item.date] || (item.day + " " + item.date);
  document.getElementById("exam-viewer-modal-committee").innerHTML = "لجنة رقم " + SecurityUtils.escapeHtml(String(item.committeeNum)) + ' <bdi dir="ltr">(' + SecurityUtils.escapeHtml(examViewerClassCode(item)) + ")</bdi>";
  document.getElementById("exam-viewer-modal-title").textContent = "تفاصيل لجنة الاختبار";
  document.getElementById("exam-viewer-modal-subject").textContent = item.subject;
  document.getElementById("exam-viewer-modal-meta").textContent =
    dateLabel + " • " + item.start + " – " + item.end + " • المدة " + item.hours + " ساعة";
  document.getElementById("exam-viewer-modal-inv1").textContent =
    item.inv1 && item.inv1.name ? item.inv1.name : "لم يُعيّن بعد";
  document.getElementById("exam-viewer-modal-inv2").textContent =
    item.inv2 && item.inv2.name ? item.inv2.name : "لم يُعيّن بعد";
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

  document.getElementById("exam-viewer-date-filters").addEventListener("click", function (event) {
    const button = event.target.closest("[data-view-date]");
    if (!button) return;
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
  const viewerThemeToggle = document.getElementById("exam-viewer-theme-toggle");
  if (viewerThemeToggle) {
    const syncViewerThemeToggle = function () {
      const isLight = document.body.classList.contains("theme-light");
      viewerThemeToggle.textContent = isLight ? "ليلي" : "نهاري";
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
