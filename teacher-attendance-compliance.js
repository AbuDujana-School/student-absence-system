/* Teacher attendance-compliance report. This module deliberately reads attendance only;
   behavior records are never accessed. */
(function () {
  "use strict";
  const state = {
    modes: { dashboard: "today", arc: "range" },
    requestIds: { dashboard: 0, arc: 0 },
    reports: { dashboard: null, arc: null },
    pendingRequests: new Map(),
    hostPrefix: ""
  };
  const hostKeyFor = prefix => prefix === "arc" ? "arc" : "dashboard";
  const currentToken = () => appAuthSession?.token || readAppAuthToken();
  function withHost(prefix, callback) {
    const previous = state.hostPrefix;
    state.hostPrefix = prefix;
    try { return callback(); }
    finally { state.hostPrefix = previous; }
  }
  function fetchComplianceOnce(request, token) {
    // Share only an identical in-flight request; completed data and decisions
    // about authorization are never cached for a later visit or refresh.
    const key = JSON.stringify([token, request]);
    const existing = state.pendingRequests.get(key);
    if (existing) return existing;
    const promise = Promise.resolve().then(() => {
      if (token !== currentToken() || !activeUser) throw new Error("تغيرت جلسة الدخول.");
      if (request.admin_records_center && !isAdminRecordsCenterScopedAccess(activeUser)) throw new Error("أُغلق مركز التقارير.");
      return appAuthRequest(request, token);
    });
    state.pendingRequests.set(key, promise);
    const clear = () => { if (state.pendingRequests.get(key) === promise) state.pendingRequests.delete(key); };
    promise.then(clear, clear);
    return promise;
  }
  function reportId(id) {
    return state.hostPrefix ? "arc" + id.charAt(0).toUpperCase() + id.slice(1) : id;
  }
  function reportElement(id) { return document.getElementById(reportId(id)); }
  function formatComplianceDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
    return match ? match[3] + "/" + match[2] + "/" + match[1] : String(value || "");
  }
  function formatCompliancePeriod(from, to) {
    const start = formatComplianceDate(from);
    return from === to ? start : start + " إلى " + formatComplianceDate(to);
  }

  function shiftComplianceIsoDate(value, days) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
    if (!match) return "";
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    if (Number.isNaN(date.getTime())) return "";
    date.setUTCDate(date.getUTCDate() + Number(days || 0));
    return date.toISOString().slice(0, 10);
  }
  function getComplianceQuickRange(preset, today) {
    const end = String(today || (typeof getOmanLocalDate === "function" ? getOmanLocalDate() : ""));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
    if (preset === "today") return { from: end, to: end };
    if (preset === "last7") {
      const from = shiftComplianceIsoDate(end, -6);
      return from ? { from, to: end } : null;
    }
    if (preset === "month") return { from: end.slice(0, 7) + "-01", to: end };
    return null;
  }
  const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"];
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[ch]);
  const normalize = value => String(value || "").normalize("NFKC")
    .replace(/[\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, "").trim();
  const classValues = value => (Array.isArray(value) ? value : String(value || "").split(/[،,؛;]+/))
    .map(item => String(item || "").trim()).filter(Boolean);
  const slotKey = (date, period, className) => date + "|" + Number(period) + "|" + normalize(className);
  function getDates() {
    const today = typeof getOmanLocalDate === "function" ? getOmanLocalDate() : new Date().toISOString().slice(0,10);
    const mode = state.modes[hostKeyFor(state.hostPrefix)];
    const from = mode === "today" ? today : (reportElement("teachersActivityFrom")?.value || "");
    const to = mode === "today" ? today : (reportElement("teachersActivityTo")?.value || "");
    return { from, to, today };
  }
  function setStatus(message, kind) {
    const el = reportElement("teachersActivityStatus");
    if (!el) return;
    el.textContent = message;
    el.className = "rounded-xl border px-4 py-3 text-xs font-bold " +
      (kind === "error" ? "border-rose-200 bg-rose-50 text-rose-800" :
       kind === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" :
       "border-sky-200 bg-sky-50 text-sky-800");
    el.classList.remove("hidden");
  }
  function setMode(mode) {
    state.hostPrefix = "";
    state.modes.dashboard = mode === "range" ? "range" : "today";
    const range = reportElement("teachersActivityRange");
    range?.classList.toggle("hidden", state.modes.dashboard !== "range");
    reportElement("teachersActivityTodayBtn")?.classList.toggle("bg-slate-900", state.modes.dashboard === "today");
    reportElement("teachersActivityTodayBtn")?.classList.toggle("text-white", state.modes.dashboard === "today");
    reportElement("teachersActivityRangeBtn")?.classList.toggle("bg-slate-900", state.modes.dashboard === "range");
    reportElement("teachersActivityRangeBtn")?.classList.toggle("text-white", state.modes.dashboard === "range");
    if (state.modes.dashboard === "range") {
      const today = getOmanLocalDate();
      const from = reportElement("teachersActivityFrom");
      const to = reportElement("teachersActivityTo");
      if (from && !from.value) from.value = today;
      if (to && !to.value) to.value = today;
    }
    loadReport();
  }
  function makeReport(data, from, to, today) {
    const teachers = Array.isArray(data.teachers) ? data.teachers : [];
    const cells = Array.isArray(data.cells) ? data.cells : [];
    const assignments = Array.isArray(data.assignments) ? data.assignments : [];
    const teacherNames = new Map();
    teachers.forEach(name => { const clean = String(name || "").trim(); if (clean) teacherNames.set(normalize(clean), clean); });
    cells.forEach(cell => { const name = String(cell.teacherName || "").trim(); if (name && !teacherNames.has(normalize(name))) teacherNames.set(normalize(name), name); });
    assignments.forEach(item => { const name = String(item.teacherName || "").trim(); if (name && !teacherNames.has(normalize(name))) teacherNames.set(normalize(name), name); });

    const versions = (Array.isArray(data.versions) ? data.versions : (data.version ? [data.version] : []))
      .map(version => ({
        id: String(version.id || ""),
        activatedDate: String(version.activatedDate || ""),
      }))
      .filter(version => version.id && /^\d{4}-\d{2}-\d{2}$/.test(version.activatedDate))
      .sort((a,b) => a.activatedDate.localeCompare(b.activatedDate));
    const scheduleByVersionDay = new Map();
    cells.filter(cell => cell.status === "teaching").forEach(cell => {
      const key = String(cell.versionId || "") + "|" + String(cell.weekday || "");
      if (!scheduleByVersionDay.has(key)) scheduleByVersionDay.set(key, []);
      scheduleByVersionDay.get(key).push(cell);
    });
    const expected = new Map();
    const ensure = name => {
      const key = normalize(name);
      if (!key) return null;
      if (!expected.has(key)) expected.set(key, { name: teacherNames.get(key) || name, slots: new Map() });
      return expected.get(key);
    };
    const cursor = new Date(from + "T12:00:00Z");
    const end = new Date(to + "T12:00:00Z");
    for (let date = new Date(cursor); date <= end; date.setUTCDate(date.getUTCDate() + 1)) {
      const dateStr = date.toISOString().slice(0,10);
      if (dateStr > today) continue;
      const weekday = typeof dutyDayForDate === "function" ? dutyDayForDate(dateStr) : DAYS[date.getUTCDay()];
      if (!DAYS.includes(weekday)) continue;
      let effectiveVersion = null;
      for (const version of versions) {
        if (version.activatedDate <= dateStr) effectiveVersion = version;
        else break;
      }
      if (!effectiveVersion) continue;
      for (const cell of scheduleByVersionDay.get(effectiveVersion.id + "|" + weekday) || []) {
        const teacher = ensure(cell.teacherName);
        if (!teacher) continue;
        for (const className of classValues(cell.classSections)) {
          const key = slotKey(dateStr, cell.period, className);
          teacher.slots.set(key, { date: dateStr, period: Number(cell.period), className, source: "teaching" });
        }
      }
      for (const item of assignments) {
        if (item.assignmentDate !== dateStr || item.versionId !== effectiveVersion.id || item.assignmentType !== "substitution") continue;
        if (!["assigned", "confirmed", "completed"].includes(String(item.status || ""))) continue;
        const teacher = ensure(item.teacherName);
        if (!teacher) continue;
        const absentTeacher = expected.get(normalize(item.absentTeacherName));
        for (const className of classValues(item.classSections)) {
          const key = slotKey(dateStr, item.period, className);
          // The active reserve assignment transfers this exact lesson away from
          // the absent teacher; only the substitute is responsible for its register.
          absentTeacher?.slots.delete(key);
          teacher.slots.set(key, { date: dateStr, period: Number(item.period), className, source: "reserve" });
        }
      }
    }

    const saved = window.TeacherAttendanceComplianceData.buildSavedAttendanceIndex(data.attendance, from, to, today);

    const rows = [];
    for (const item of expected.values()) {
      const complete = [], pending = [];
      const slotEntries = Array.from(item.slots.entries());
      const classOrder = new Map((typeof window.sortClassesList === "function"
        ? window.sortClassesList([...new Set(slotEntries.map(entry => entry[1].className))])
        : [...new Set(slotEntries.map(entry => entry[1].className))])
        .map((className, index) => [className, index]));
      slotEntries.sort((a,b) =>
        (classOrder.get(a[1].className) ?? 999) - (classOrder.get(b[1].className) ?? 999) ||
        a[1].date.localeCompare(b[1].date) || a[1].period - b[1].period);
      for (const [key, slot] of slotEntries) {
        const savedTeacher = saved.get(key);
        const label = slot.className + " — الحصة " + slot.period;
        if (savedTeacher && savedTeacher === normalize(item.name)) complete.push(label);
        else pending.push(label);
      }
      const total = complete.length + pending.length;
      if (!total) continue;
      rows.push({
        name: item.name, total, complete, pending,
        percentage: total ? complete.length / total * 100 : 0,
      });
    }
    rows.sort((a,b) => a.percentage - b.percentage || b.pending.length - a.pending.length || a.name.localeCompare(b.name,"ar"));
    return {
      rows, totalTeachers: teachers.length, totalLessons: rows.reduce((sum,row)=>sum+row.total,0),
      completeLessons: rows.reduce((sum,row)=>sum+row.complete.length,0),
      pendingLessons: rows.reduce((sum,row)=>sum+row.pending.length,0),
      from, to, version: data.version,
    };
  }
  function listHtml(items, tone) {
    if (!items.length) return '<span class="compliance-empty">—</span>';
    const marker = tone === "complete" ? "✓" : "•";
    return '<ul class="compliance-lesson-list">' + items.map(item =>
      '<li><span class="lesson-marker" aria-hidden="true">' + marker + '</span><span>' + esc(item) + '</span></li>'
    ).join("") + '</ul>';
  }
  async function loadReport(fromOverride, toOverride, options) {
    const hostPrefix = options?.hostPrefix === "arc" ? "arc" : "";
    state.hostPrefix = hostPrefix;
    installComplianceQuickRangeControls();
    const hostKey = hostKeyFor(hostPrefix);
    const requestId = ++state.requestIds[hostKey];
    state.reports[hostKey] = null;
    const printButton = reportElement("teachersActivityPrintBtn");
    if (printButton) printButton.disabled = true;
    if (typeof fromOverride === "string" || typeof toOverride === "string") state.modes[hostKey] = "range";
    const dates = getDates();
    if (typeof fromOverride === "string") dates.from = fromOverride;
    if (typeof toOverride === "string") dates.to = toOverride;
    if (!dates.from || !dates.to || dates.from > dates.to) {
      setStatus("تحقق من تاريخ البداية والنهاية.", "error"); return;
    }
    if (dates.from > dates.today) {
      setStatus("لا يمكن إعداد تقرير لفترة مستقبلية.", "error"); return;
    }
    if ((Date.parse(dates.to+"T00:00:00Z") - Date.parse(dates.from+"T00:00:00Z")) / 86400000 > 366) {
      setStatus("الفترة القصوى للتقرير 367 يوماً.", "error"); return;
    }
    const body = reportElement("teachersActivityTableBody");
    if (!body) return;
    const token = currentToken();
    const reportRequest = { action:"timetable_activity_report_data", dateFrom:dates.from, dateTo:dates.to };
    // The records-center grant belongs only to its own modal, never the dashboard.
    if (hostKey === "arc" && typeof isAdminRecordsCenterScopedAccess === "function" && isAdminRecordsCenterScopedAccess(activeUser)) {
      reportRequest.admin_records_center = true;
    }
    const isCurrent = () => requestId === state.requestIds[hostKey] &&
      token === currentToken() && !!activeUser &&
      withHost(hostPrefix, () => reportElement("teachersActivityTableBody") === body) &&
      (!reportRequest.admin_records_center || isAdminRecordsCenterScopedAccess(activeUser));
    body.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-slate-500"><i class="fa-solid fa-spinner fa-spin ml-2"></i> جارٍ احتساب الحصص والتحقق من كشوف الرصد...</td></tr>';
    setStatus("جارٍ تحميل الجدول الأسبوعي وتكليفات الاحتياط وسجلات الحفظ.", "info");
    try {
      if (!token) throw new Error("انتهت جلسة الدخول. سجّل الدخول مجدداً.");
      const data = await fetchComplianceOnce(reportRequest, token);
      if (!isCurrent()) return;
      if (!data?.version) throw new Error("لا توجد نسخة جدول أسبوعي نشطة. لا يمكن احتساب الالتزام بدقة.");
      const report = makeReport(data, dates.from, dates.to, dates.today);
      state.reports[hostKey] = { report, token, body, scoped: !!reportRequest.admin_records_center };
      withHost(hostPrefix, () => {
        render(report);
        setStatus("تم تحديث التقرير. الحصة مكتملة فقط إذا وُجد سجل حفظ للحصة وكان اسم المعلم المسجل مطابقاً للمعلم المكلف.", "success");
      });
    } catch (error) {
      if (!isCurrent()) return;
      state.reports[hostKey] = null;
      withHost(hostPrefix, () => {
        body.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-rose-700">'+esc(error?.message || "تعذر تحميل التقرير.")+'</td></tr>';
        reportElement("teachersActivityPrintBtn")?.setAttribute("disabled","disabled");
        setStatus(error?.message || "تعذر تحميل التقرير.", "error");
      });
    }
  }
  const COMPLIANCE_PRINT_SCOPES = Object.freeze({
    all: { title: "تقرير الالتزام العام برصد الغياب", fileName: "تقرير الالتزام العام برصد الغياب" },
    full: { title: "المعلمون الملتزمون بتسجيل الغياب", fileName: "المعلمون الملتزمون بتسجيل الغياب" },
    partial: { title: "المعلمون ذوو الرصد الجزئي للغياب", fileName: "المعلمون ذوو الرصد الجزئي للغياب" },
    zero: { title: "المعلمون الذين لم يرصدوا الغياب", fileName: "المعلمون الذين لم يرصدوا الغياب" }
  });
  function getComplianceRowStatus(row) {
    const total = Math.max(0, Number(row?.total || 0));
    const completeCount = Array.isArray(row?.complete) ? row.complete.length : 0;
    if (total > 0 && completeCount >= total) return "full";
    if (completeCount <= 0) return "zero";
    return "partial";
  }
  function getCompliancePrintSelection(rows, scope) {
    const selectedScope = Object.prototype.hasOwnProperty.call(COMPLIANCE_PRINT_SCOPES, scope) ? scope : "all";
    const config = COMPLIANCE_PRINT_SCOPES[selectedScope];
    const sourceRows = Array.isArray(rows) ? rows : [];
    return {
      scope: selectedScope,
      title: config.title,
      fileName: config.fileName,
      rows: selectedScope === "all" ? sourceRows.slice() : sourceRows.filter(row => getComplianceRowStatus(row) === selectedScope)
    };
  }
  function printReport(options) {
    state.hostPrefix = options?.hostPrefix === "arc" ? "arc" : "";
    const saved = state.reports[hostKeyFor(state.hostPrefix)];
    const sourceReport = saved && saved.token === currentToken() && !!activeUser &&
      saved.body === reportElement("teachersActivityTableBody") &&
      (!saved.scoped || (typeof isAdminRecordsCenterScopedAccess === "function" && isAdminRecordsCenterScopedAccess(activeUser)))
      ? saved.report : null;
    if (!sourceReport?.rows?.length) { setStatus("لا توجد بيانات جاهزة للطباعة.", "error"); return; }
    const selection = getCompliancePrintSelection(sourceReport.rows, options?.scope);
    if (!selection.rows.length) { setStatus("لا يوجد معلمون ضمن خيار الطباعة المحدد.", "error"); return; }
    const report = {
      ...sourceReport,
      rows: selection.rows,
      totalTeachers: selection.rows.length,
      totalLessons: selection.rows.reduce((sum,row) => sum + Number(row.total || 0), 0),
      completeLessons: selection.rows.reduce((sum,row) => sum + (Array.isArray(row.complete) ? row.complete.length : 0), 0),
      pendingLessons: selection.rows.reduce((sum,row) => sum + (Array.isArray(row.pending) ? row.pending.length : 0), 0)
    };
    // Keep the report preview inside the app so popup blockers cannot silently swallow the action.
    const period = report.from === report.to
      ? '<bdi class="period-date" dir="ltr">' + esc(formatComplianceDate(report.from)) + '</bdi>'
      : '<bdi class="period-date" dir="ltr">' + esc(formatComplianceDate(report.from)) + '</bdi><span class="period-separator">إلى</span><bdi class="period-date" dir="ltr">' + esc(formatComplianceDate(report.to)) + '</bdi>';
    const full = report.rows.filter(row => row.percentage === 100).length;
    const zero = report.rows.filter(row => row.complete.length === 0).length;
    const partial = report.rows.length - full - zero;
    const rows = report.rows.map((row,index) => {
      const status = row.percentage === 100 ? "full" : row.complete.length === 0 ? "zero" : "partial";
      const lessons = (items, kind) => items.length
        ? '<ul class="lesson-list lesson-list--' + kind + '">' + items.map(item => '<li>' + esc(item) + '</li>').join("") + '</ul>'
        : '<span class="empty">—</span>';
      return '<tr class="status-' + status + '">' +
        '<td class="serial">' + (index + 1) + '</td>' +
        '<td class="name">' + esc(row.name) + '</td>' +
        '<td class="num">' + row.total + '</td>' +
        '<td class="pct"><strong>' + row.percentage.toFixed(1) + '%</strong><span class="status-label">' +
          (status === "full" ? "رصد جميع الحصص" : status === "zero" ? "لم يرصد" : "رصد بعض الحصص") + '</span></td>' +
        '<td class="lessons complete">' + lessons(row.complete,"complete") + '</td>' +
        '<td class="lessons pending">' + lessons(row.pending,"pending") + '</td>' +
        '</tr>';
    }).join("");
    const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(selection.fileName) + '</title>' +
      '<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;600;700;800;900&display=swap" rel="stylesheet"><style>' +
      '@page{size:A4 landscape;margin:9mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      'html,body{margin:0;padding:0}body{font-family:Tajawal,Arial,sans-serif;color:#172b3b;font-size:13px;line-height:1.55;background:#fff}' +
      '.official{border:1.6px solid #183653;border-top:5px solid #183653;padding:9px 14px 8px;text-align:center;margin-bottom:9px;break-inside:avoid}' +
      '.official-lines{font-size:13px;font-weight:800;line-height:1.65;color:#263f55}.official h1{font-size:21px;line-height:1.3;margin:5px 0 2px;color:#123653;font-weight:900}.period{display:flex;justify-content:center;align-items:center;flex-wrap:wrap;gap:10px;margin:7px auto 0;padding:7px 12px;border:1.5px solid #a9c3d8;border-radius:8px;background:#eaf2f8;color:#123653;font-size:15px;font-weight:900}.period-label{color:#405b73}.period-values{display:inline-flex;align-items:center;gap:8px}.period-date{display:inline-block;direction:ltr;unicode-bidi:isolate;background:#fff;border:1px solid #b9cddd;border-radius:6px;padding:3px 9px;color:#102f49!important;font-size:16px;font-weight:900;font-variant-numeric:tabular-nums;letter-spacing:.25px}.period-separator{color:#405b73;font-size:13px;font-weight:900}' +
      '.summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;margin:8px 0}.kpi{border:1px solid #cbd8e2;border-radius:7px;padding:7px 9px;background:#f5f8fb;text-align:center;min-height:56px;break-inside:avoid}.kpi-label{display:block;font-size:12px;font-weight:800;color:#526579}.kpi-value{display:block;font-size:21px;font-weight:900;line-height:1.25;color:#183653}.kpi--done{background:#effaf5;border-color:#b8e2cd}.kpi--done .kpi-value{color:#08734b}.kpi--pending{background:#fff5f4;border-color:#f0c7c3}.kpi--pending .kpi-value{color:#a63131}' +
      '.classification{display:flex;gap:8px;margin:7px 0 10px}.class-item{flex:1;border:1px solid #d6e0e8;border-radius:6px;padding:6px 9px;text-align:center;font-weight:800;background:#fafcfd}.class-item b{font-size:17px;margin-inline-start:5px}.class-item.full{color:#08734b}.class-item.partial{color:#98620a}.class-item.zero{color:#a63131}' +
      'table{width:100%;border-collapse:collapse;table-layout:fixed;direction:rtl}thead{display:table-header-group}tfoot{display:table-footer-group}th{background:#183653;color:#fff;font-size:13px;font-weight:900;padding:8px 5px;border:1px solid #183653;text-align:center}td{border:1px solid #cbd5df;padding:6px 7px;vertical-align:top;font-size:13px;line-height:1.5;overflow-wrap:break-word;word-break:normal}tbody tr:nth-child(even){background:#f7f9fb}.serial,.num,.pct{text-align:center;vertical-align:middle;font-weight:900;font-variant-numeric:tabular-nums}.serial{color:#64748b}.name{font-size:14px;font-weight:900;white-space:normal;overflow-wrap:normal;word-break:normal}.pct strong{display:block;font-size:15px;color:#183653}.status-label{display:block;font-size:11px;font-weight:800;margin-top:2px;color:#526579}.status-full{background:#f0faf5!important}.status-partial{background:#fffaf0!important}.status-zero{background:#fff5f5!important}.lessons{font-size:12.5px}.lesson-list{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:3px 9px}.lesson-list li{display:inline-block;white-space:nowrap;break-inside:avoid;page-break-inside:avoid}.complete .lesson-list li:before{content:"✓ ";color:#08734b;font-weight:900}.pending .lesson-list li:before{content:"• ";color:#b33b3b;font-weight:900}.empty{color:#94a3b8}.signatures{display:flex;justify-content:space-between;gap:40px;margin:20px 8px 0;break-inside:avoid;font-size:14px;font-weight:900}.signatures div{width:42%;text-align:center;padding-top:7px}.signatures .line{display:block;border-top:1px solid #8292a0;margin-top:34px;padding-top:5px;color:#34495e}' +
      '.toolbar{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:14px 0;padding:10px 12px;border:1px solid #cbdbea;border-radius:8px;background:#f1f6fb;color:#29445e;font-size:13px}.toolbar-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.toolbar button{border:0;border-radius:7px;background:#183653;color:white;padding:10px 18px;font:inherit;font-weight:900;cursor:pointer;white-space:nowrap}.toolbar button.secondary{background:#526579}' +
      '@media screen{body{padding:12px;background:#eef2f6}.page{max-width:1200px;margin:0 auto;background:#fff;padding:16px;box-shadow:0 5px 22px #17324d18;border-radius:10px}}' +
      '@media print{body{padding:0;background:#fff}.page{padding:0;max-width:none;box-shadow:none}.toolbar{display:none!important}.period{background:#eaf2f8!important;border-color:#a9c3d8!important;color:#123653!important}.period-date{background:#fff!important;color:#102f49!important;border-color:#b9cddd!important}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}.official,.kpi,.classification,.signatures,.period{break-inside:avoid;page-break-inside:avoid}th,td{font-size:13px} .lesson-list li{white-space:nowrap}}' +
      '</style></head><body><main class="page">' +
      '<header class="official"><div class="official-lines">سلطنة عمان — وزارة التعليم<br>المديرية العامة للتعليم بمحافظة شمال الباطنة<br>إدارة التعليم بالسويق<br>مدرسة أبو دجانة الأنصاري للبنين (9 - 12)</div><h1>' + esc(selection.title) + '</h1><div class="period"><span class="period-label">الفترة الزمنية</span><span class="period-values">' + period + '</span></div></header>' +
      '<section class="summary">' +
      '<div class="kpi"><span class="kpi-label">إجمالي المعلمين</span><strong class="kpi-value">' + Number(report.totalTeachers || report.rows.length) + '</strong></div>' +
      '<div class="kpi"><span class="kpi-label">إجمالي الحصص</span><strong class="kpi-value">' + report.totalLessons + '</strong></div>' +
      '<div class="kpi kpi--done"><span class="kpi-label">إجمالي الحصص المرصودة</span><strong class="kpi-value">' + report.completeLessons + '</strong></div>' +
      '<div class="kpi kpi--pending"><span class="kpi-label">إجمالي الحصص غير المرصودة</span><strong class="kpi-value">' + report.pendingLessons + '</strong></div></section>' +
      '<section class="classification"><div class="class-item full">رصد جميع الحصص <b>' + full + '</b></div><div class="class-item partial">رصد بعض الحصص <b>' + partial + '</b></div><div class="class-item zero">لم يرصد الغياب <b>' + zero + '</b></div></section>' +
      '<table><colgroup><col style="width:4%"><col style="width:18%"><col style="width:8%"><col style="width:12%"><col style="width:29%"><col style="width:29%"></colgroup><thead><tr><th>م</th><th>اسم المعلم</th><th>عدد الحصص</th><th>نسبة الالتزام</th><th>الحصص المرصودة</th><th>الحصص غير المرصودة</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<footer class="signatures"><div>مساعد مدير المدرسة<span class="line">التوقيع: ........................................</span></div><div>مدير المدرسة<span class="line">التوقيع: ........................................</span></div></footer>' +
      '<div class="toolbar"><strong>لطباعة التقرير أو حفظه بصيغة PDF استخدم زر الطباعة.</strong><div class="toolbar-actions"><button type="button" onclick="window.focus();window.print()">طباعة / حفظ PDF</button><button class="secondary" type="button" onclick="parent.closeTeachersActivityPdfPreview()">إغلاق المعاينة</button></div></div>' +
      '</main></body></html>';
    if (typeof window.closeTeachersActivityPdfPreview === "function") window.closeTeachersActivityPdfPreview();
    const previousOverflow = document.body.style.overflow || "";
    const printFrame = document.createElement("iframe");
    printFrame.id = "teachersActivityPdfPreview";
    printFrame.setAttribute("title", selection.fileName + " - معاينة PDF");
    printFrame.setAttribute("aria-label", selection.fileName + " - معاينة PDF");
    printFrame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;border:0;background:#fff;z-index:2147483647";
    printFrame.dataset.previousBodyOverflow = previousOverflow;
    document.body.appendChild(printFrame);
    document.body.style.overflow = "hidden";
    const w = printFrame.contentWindow;
    const closePreview = () => {
      const frame = document.getElementById("teachersActivityPdfPreview");
      if (frame) {
        document.body.style.overflow = frame.dataset.previousBodyOverflow || "";
        frame.remove();
      } else {
        document.body.style.overflow = previousOverflow;
      }
      if (window.closeTeachersActivityPdfPreview === closePreview) delete window.closeTeachersActivityPdfPreview;
    };
    window.closeTeachersActivityPdfPreview = closePreview;
    if (!w || !w.document) {
      closePreview();
      setStatus("تعذر تجهيز معاينة التقرير في هذا المتصفح.", "error");
      return;
    }
    w.addEventListener("afterprint", closePreview, { once: true });
    try {
      w.document.open();
      w.document.write(html);
      w.document.close();
      w.focus();
      if (typeof w.print === "function") w.print();
      setStatus("تم تجهيز التقرير. عند ظهور نافذة الطباعة اختر «حفظ كملف PDF». وإذا لم تظهر، استخدم زر «طباعة / حفظ PDF» داخل المعاينة.", "success");
    } catch (error) {
      closePreview();
      setStatus("تعذر فتح الطباعة: " + (error?.message || "خطأ غير معروف"), "error");
    }
  }
  window.setTeachersActivityMode = setMode;
  window.loadTeachersActivityCompliance = loadReport;
  window.printTeachersActivityPDF = printReport;
  window.renderTeachersActivity = function(from, to) {
    const panel = document.getElementById("dashboardTeachersActivity");
    if (!panel || panel.closest(".hidden")) return;
    return loadReport(from, to, { hostPrefix: "" });
  };
  window.invalidateTeacherAttendanceCompliance = function() {
    for (const host of ["dashboard", "arc"]) {
      state.requestIds[host]++;
      state.reports[host] = null;
      state.modes[host] = host === "arc" ? "range" : "today";
      withHost(host === "arc" ? "arc" : "", () => {
        const body = reportElement("teachersActivityTableBody");
        const summary = reportElement("teachersActivitySummary");
        const print = reportElement("teachersActivityPrintBtn");
        if (body) body.textContent = "";
        if (summary) summary.textContent = "";
        if (print) print.disabled = true;
      });
    }
    state.pendingRequests.clear();
    window.closeTeachersActivityPdfPreview?.();
  };
  document.addEventListener("DOMContentLoaded", () => {
    const today = typeof getOmanLocalDate === "function" ? getOmanLocalDate() : new Date().toISOString().slice(0,10);
    const from = document.getElementById("teachersActivityFrom");
    const to = document.getElementById("teachersActivityTo");
    if (from && !from.value) from.value = today;
    if (to && !to.value) to.value = today;
    // Defer the report query until a user opens or refreshes the report.
  });


  function installComplianceQuickRangeControls() {
    const hostPrefix = state.hostPrefix;
    const from = reportElement("teachersActivityFrom");
    const to = reportElement("teachersActivityTo");
    if (!from || !to) return;

    const groupId = reportId("teachersActivityQuickRanges");
    let group = document.getElementById(groupId);
    if (!group) {
      const dateGrid = from.parentElement?.parentElement;
      if (!dateGrid || dateGrid !== to.parentElement?.parentElement) return;

      group = document.createElement("div");
      group.id = groupId;
      group.className = "tac-quick-range-toolbar";
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "اختيار فترة سريعة");

      const presets = [
        { key: "today", label: "اليوم" },
        { key: "last7", label: "آخر 7 أيام" },
        { key: "month", label: "الشهر الحالي" }
      ];
      presets.forEach(preset => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "tac-quick-range-btn";
        button.dataset.rangePreset = preset.key;
        button.textContent = preset.label;
        button.addEventListener("click", () => {
          const today = typeof getOmanLocalDate === "function" ? getOmanLocalDate() : "";
          const range = getComplianceQuickRange(preset.key, today);
          if (!range) {
            withHost(hostPrefix, () => setStatus("تعذر تحديد الفترة. تحقق من تاريخ اليوم.", "error"));
            return;
          }
          from.value = range.from;
          to.value = range.to;
          state.modes[hostKeyFor(hostPrefix)] = "range";
          updateActivePreset(preset.key);
          loadReport(range.from, range.to, { hostPrefix });
        });
        group.appendChild(button);
      });

      const styleId = reportId("teacherComplianceQuickRangeStyles");
      if (!document.getElementById(styleId)) {
        const style = document.createElement("style");
        style.id = styleId;
        style.textContent =
          ".tac-quick-range-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:12px;direction:rtl}" +
          ".tac-quick-range-btn{appearance:none;border:1px solid #cbd5e1;border-radius:999px;background:#fff;color:#334155;padding:9px 17px;font:inherit;font-size:13px;font-weight:800;cursor:pointer;transition:background .15s,border-color .15s,box-shadow .15s}" +
          ".tac-quick-range-btn:hover{border-color:#0f766e;background:#f0fdfa}" +
          ".tac-quick-range-btn:focus-visible{outline:3px solid #99f6e4;outline-offset:2px}" +
          ".tac-quick-range-btn.is-active{border-color:#0f766e;background:#0f766e;color:#fff;box-shadow:0 0 0 3px #ccfbf1;font-weight:900}" +
          "@media(max-width:520px){.tac-quick-range-toolbar{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.tac-quick-range-btn{padding:9px 5px;font-size:12px;white-space:nowrap}}";
        document.head.appendChild(style);
      }

      if (dateGrid.parentNode) dateGrid.parentNode.insertBefore(group, dateGrid);
    }

    const updateActivePreset = (forcedPreset) => {
      const today = typeof getOmanLocalDate === "function" ? getOmanLocalDate() : "";
      let selected = forcedPreset || "";
      if (!selected) {
        for (const key of ["today", "last7", "month"]) {
          const range = getComplianceQuickRange(key, today);
          if (range && from.value === range.from && to.value === range.to) {
            selected = key;
            break;
          }
        }
      }
      group.querySelectorAll(".tac-quick-range-btn").forEach(button => {
        const active = button.dataset.rangePreset === selected;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", active ? "true" : "false");
      });
    };

    if (from.dataset.quickRangeListener !== "true") {
      from.dataset.quickRangeListener = "true";
      from.addEventListener("input", () => updateActivePreset());
      from.addEventListener("change", () => updateActivePreset());
    }
    if (to.dataset.quickRangeListener !== "true") {
      to.dataset.quickRangeListener = "true";
      to.addEventListener("input", () => updateActivePreset());
      to.addEventListener("change", () => updateActivePreset());
    }
    updateActivePreset();
  }
  function installComplianceModernUI() {
    installComplianceQuickRangeControls();
    const styleId = state.hostPrefix === "arc" ? "teacherComplianceModernStylesArc" : "teacherComplianceModernStyles";
    if (!document.getElementById(styleId)) {
      const style = document.createElement("style");
      style.id = styleId;
      style.textContent = "#teachersActivityReportHeader{direction:rtl;text-align:center;padding:16px 12px;margin:0 0 14px;border:1px solid #dbe4ee;border-radius:16px;background:linear-gradient(145deg,#fff,#f4f8fc);color:#17324d}#teachersActivityReportHeader .official-lines{font-size:clamp(12px,2vw,16px);font-weight:800;line-height:1.85}#teachersActivityReportHeader h2{font-size:clamp(18px,2.5vw,24px);font-weight:900;margin:8px 0 2px;color:#123653}#teachersActivityReportHeader .report-period{font-size:12px;color:#64748b;font-weight:700}#teachersActivityKpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:0 0 14px;direction:rtl}#teachersActivityKpis .kpi{border:1px solid;border-radius:14px;padding:12px;display:flex;align-items:center;justify-content:space-between;gap:8px}#teachersActivityKpis .kpi-label{font-size:12px;font-weight:800;line-height:1.5}#teachersActivityKpis .kpi-value{font-size:28px;font-weight:900;line-height:1}#teachersActivityKpis .kpi--full{background:#ecfdf5;border-color:#a7f3d0;color:#065f46}#teachersActivityKpis .kpi--partial{background:#fffbeb;border-color:#fde68a;color:#92400e}#teachersActivityKpis .kpi--zero{background:#fff1f2;border-color:#fecdd3;color:#9f1239}#teachersActivityTableBody tr.compliance-row--full{background:#ecfdf5!important}#teachersActivityTableBody tr.compliance-row--partial{background:#fffbeb!important}#teachersActivityTableBody tr.compliance-row--zero{background:#fff1f2!important}#teachersActivityTableBody .compliance-status{display:inline-flex;border-radius:99px;padding:5px 9px;font-size:11px;font-weight:900;white-space:nowrap}#teachersActivityTableBody .compliance-status--full{background:#d1fae5;color:#065f46}#teachersActivityTableBody .compliance-status--partial{background:#fef3c7;color:#92400e}#teachersActivityTableBody .compliance-status--zero{background:#ffe4e6;color:#9f1239}#teachersActivityTableBody .compliance-progress{height:5px;background:#e2e8f0;border-radius:99px;overflow:hidden;margin-top:7px;min-width:60px}#teachersActivityTableBody .compliance-progress>span{display:block;height:100%;border-radius:99px}#teachersActivityTableBody .compliance-row--full .compliance-progress>span{background:#059669}#teachersActivityTableBody .compliance-row--partial .compliance-progress>span{background:#d97706}#teachersActivityTableBody .compliance-row--zero .compliance-progress>span{background:#e11d48}.teachers-activity-table-scroll{max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch;border-radius:12px}.teachers-activity-table-scroll table{min-width:850px;width:100%}#teachersActivityTableBody td{overflow-wrap:anywhere;line-height:1.7}@media(max-width:640px){#teachersActivityKpis{gap:6px}#teachersActivityKpis .kpi{display:block;text-align:center;padding:9px 6px}#teachersActivityKpis .kpi-label{font-size:10px;min-height:30px;display:flex;align-items:center;justify-content:center}#teachersActivityKpis .kpi-value{font-size:24px;margin-top:5px}#teachersActivityReportHeader{padding:12px 8px}#teachersActivityReportHeader .official-lines{font-size:11px}}@media print{#teachersActivityReportHeader{box-shadow:none;border:1.5px solid #183653;border-radius:0;padding:7px;margin-bottom:7px}#teachersActivityKpis{gap:6px;margin-bottom:7px}#teachersActivityKpis .kpi{padding:6px 8px;border-radius:5px}.teachers-activity-table-scroll{overflow:visible!important}.teachers-activity-table-scroll table{min-width:0!important;width:100%!important}#teachersActivityTableBody tr{break-inside:avoid;page-break-inside:avoid}}";
      style.textContent += "#teachersActivityTableBody td{font-size:14px!important;padding:8px 9px!important;line-height:1.55!important}#teachersActivityTableBody td:first-child{font-size:16px!important;font-weight:900!important;color:#172b45!important}#teachersActivityTableBody .compliance-status{font-size:12px!important;padding:5px 10px!important}#teachersActivityTableBody .compliance-empty{font-size:14px;color:#64748b}#teachersActivityTableBody .compliance-lesson-list{display:flex;flex-direction:column;align-items:stretch;gap:4px;list-style:none;margin:0;padding:0}#teachersActivityTableBody .compliance-lesson-list li{display:flex;align-items:flex-start;gap:7px;font-size:14px;line-height:1.45;padding:2px 0;overflow-wrap:anywhere}#teachersActivityTableBody .lesson-marker{flex:0 0 17px;font-weight:900;color:#047857}#teachersActivityTableBody td:nth-child(4) .lesson-marker{color:#be123c}#teachersActivityKpis .kpi-label{font-size:14px!important;line-height:1.45!important}#teachersActivityKpis .kpi{min-height:76px;padding:12px 14px!important}@media(max-width:640px){#teachersActivityTableBody td{font-size:14px!important;padding:8px!important}#teachersActivityTableBody td:first-child{font-size:16px!important}#teachersActivityKpis .kpi-label{font-size:12px!important;min-height:42px}#teachersActivityKpis .kpi{min-height:84px}}@media print{#teachersActivityTableBody td{font-size:14px!important}#teachersActivityTableBody td:first-child{font-size:16px!important}}";
      style.textContent += "#teachersActivityTableBody{font-size:14px!important}#teachersActivityTableBody tr{height:auto}#teachersActivityTableBody td.compliance-cell{padding:5px 6px!important;vertical-align:top!important;font-size:14px!important;line-height:1.45!important;min-width:0!important}#teachersActivityTableBody td.compliance-cell--name{width:23%;min-width:135px;font-size:16px!important;font-weight:900!important;line-height:1.55!important}#teachersActivityTableBody td.compliance-cell--count{width:8%;min-width:48px;white-space:nowrap}#teachersActivityTableBody td.compliance-cell--lessons{min-width:0}#teachersActivityTableBody td.compliance-cell--lessons:nth-child(3){width:25%}#teachersActivityTableBody td.compliance-cell--lessons:nth-child(4){width:31%}#teachersActivityTableBody td.compliance-cell--percentage{width:13%;min-width:76px;white-space:nowrap}#teachersActivityTableBody .compliance-lesson-list{gap:2px!important;margin:0!important;padding:0!important}#teachersActivityTableBody .compliance-lesson-list li{gap:4px!important;padding:1px 0!important;font-size:14px!important;line-height:1.4!important}#teachersActivityTableBody .lesson-marker{flex-basis:13px!important}#teachersActivityTableBody .compliance-status{padding:4px 7px!important;font-size:12px!important}#teachersActivityTableBody .compliance-progress{margin-top:5px!important;height:4px!important}.teachers-activity-table-scroll table{width:100%!important;min-width:620px!important;table-layout:fixed!important;border-collapse:collapse!important}.teachers-activity-table-scroll th{padding:7px 5px!important;font-size:13px!important;line-height:1.35!important;white-space:normal!important}.teachers-activity-table-scroll th:nth-child(1){width:23%!important}.teachers-activity-table-scroll th:nth-child(2){width:8%!important}.teachers-activity-table-scroll th:nth-child(3){width:25%!important}.teachers-activity-table-scroll th:nth-child(4){width:31%!important}.teachers-activity-table-scroll th:nth-child(5){width:13%!important}@media(max-width:640px){.teachers-activity-table-scroll table{min-width:620px!important}.teachers-activity-table-scroll{overflow-x:auto!important}.teachers-activity-table-scroll th{font-size:13px!important}#teachersActivityTableBody td.compliance-cell{padding:5px!important}#teachersActivityTableBody td.compliance-cell--name{min-width:135px;font-size:16px!important}}@media print{.teachers-activity-table-scroll{overflow:visible!important}.teachers-activity-table-scroll table{min-width:0!important;width:100%!important;table-layout:fixed!important}#teachersActivityTableBody td.compliance-cell{padding:4px 5px!important;font-size:14px!important}#teachersActivityTableBody td.compliance-cell--name{font-size:16px!important}#teachersActivityTableBody .compliance-lesson-list li{font-size:13px!important;line-height:1.35!important}}";
      if (state.hostPrefix === "arc") style.textContent = style.textContent.replaceAll("#teachersActivity", "#arcTeachersActivity");
      document.head.appendChild(style);
    }
    const summary = reportElement("teachersActivitySummary");
    if (!summary) return;
    if (!reportElement("teachersActivityReportHeader")) {
      const header = document.createElement("section");
      header.id = reportId("teachersActivityReportHeader");
      header.innerHTML = '<div class="official-lines">سلطنة عمان<br>وزارة التعليم<br>المديرية العامة للتعليم بمحافظة شمال الباطنة<br>إدارة التعليم بالسويق<br>مدرسة أبو دجانة الأنصاري للبنين ( 9 - 12 )</div><h2>تقرير الالتزام برصد الغياب</h2><div class="report-period" id="' + reportId("teachersActivityHeaderPeriod") + '"></div>';
      summary.parentElement.insertBefore(header, summary);
    }
    if (!reportElement("teachersActivityKpis")) {
      const kpis = document.createElement("section");
      kpis.id = reportId("teachersActivityKpis");
      kpis.innerHTML = '<div class="kpi kpi--full"><div class="kpi-label">المعلمون الملتزمون بالكامل</div><div class="kpi-value" id="' + reportId("teachersActivityFullCount") + '">0</div></div><div class="kpi kpi--partial"><div class="kpi-label">المعلمون برصد جزئي</div><div class="kpi-value" id="' + reportId("teachersActivityPartialCount") + '">0</div></div><div class="kpi kpi--zero"><div class="kpi-label">المعلمون الذين لم يرصدوا الغياب</div><div class="kpi-value" id="' + reportId("teachersActivityZeroCount") + '">0</div></div>';
      summary.parentElement.insertBefore(kpis, summary);
    }
    const table = reportElement("teachersActivityTableBody")?.closest("table");
    if (table && table.parentElement && !table.parentElement.classList.contains("teachers-activity-table-scroll")) {
      const wrap = document.createElement("div");
      wrap.className = "teachers-activity-table-scroll";
      table.parentElement.insertBefore(wrap, table);
      wrap.appendChild(table);
    }
  }
  function render(report) {
    installComplianceModernUI();
    const body = reportElement("teachersActivityTableBody");
    if (!body) return;
    const rows = report.rows;
    const full = rows.filter(r => r.percentage === 100).length;
    const zero = rows.filter(r => r.complete.length === 0).length;
    const partial = rows.length - full - zero;
    const setCount = (id, value) => { const el = reportElement(id); if (el) el.textContent = value; };
    setCount("teachersActivityFullCount", full);
    setCount("teachersActivityPartialCount", partial);
    setCount("teachersActivityZeroCount", zero);
    const period = formatCompliancePeriod(report.from, report.to);
    setCount("teachersActivityHeaderPeriod", "الفترة: " + period);
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-slate-500">لا توجد حصص تدريس أو احتياط مطلوبة ضمن الفترة المحددة.</td></tr>';
    } else {
      body.innerHTML = rows.map(row => {
        const status = row.percentage === 100 ? "full" : row.complete.length === 0 ? "zero" : "partial";
        const label = status === "full" ? "التزام كامل" : status === "zero" ? "لم يسجل" : "رصد جزئي";
        return '<tr class="align-top compliance-row--' + status + '"><td class="compliance-cell compliance-cell--name font-black text-slate-800">' + esc(row.name) + '<div class="mt-2"><span class="compliance-status compliance-status--' + status + '">' + label + '</span></div></td><td class="compliance-cell compliance-cell--count text-center font-black tabular-nums">' + row.total + '</td><td class="compliance-cell compliance-cell--lessons">' + listHtml(row.complete,"complete") + '</td><td class="compliance-cell compliance-cell--lessons">' + listHtml(row.pending,"pending") + '</td><td class="compliance-cell compliance-cell--percentage text-center"><span class="compliance-status compliance-status--' + status + '">' + row.percentage.toFixed(1) + '%</span><div class="compliance-progress"><span style="width:' + row.percentage + '%"></span></div></td></tr>';
      }).join("");
    }
    const summaryEl = reportElement("teachersActivitySummary");
    if (summaryEl) summaryEl.innerHTML = '<span class="rounded-xl bg-slate-100 px-3 py-2">الفترة: <b>' + esc(period) + '</b></span><span class="rounded-xl bg-slate-100 px-3 py-2">إجمالي الحصص: <b>' + report.totalLessons + '</b></span><span class="rounded-xl bg-emerald-50 px-3 py-2 text-emerald-800">رُصدت: <b>' + report.completeLessons + '</b></span><span class="rounded-xl bg-rose-50 px-3 py-2 text-rose-800">لم تُرصد: <b>' + report.pendingLessons + '</b></span>';
    const button = reportElement("teachersActivityPrintBtn");
    if (button) button.disabled = !rows.length;
  }
  document.addEventListener("DOMContentLoaded", installComplianceModernUI);

})();