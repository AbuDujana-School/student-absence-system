// =========================================================================
// MODULE 7: UI Feedback Helpers (Toast & Clipboard)
// =========================================================================
'use strict';

function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  const colors = {
    success: 'bg-emerald-600 text-white border border-emerald-400/50',
    error: 'bg-rose-600 text-white border border-rose-400/50',
    warning: 'bg-amber-600 text-white border border-amber-400/50',
    info: 'bg-slate-800 text-white border border-white/20'
  };
  el.className = `${colors[type] || colors.info} px-4 py-3 rounded-2xl shadow-2xl text-xs sm:text-sm font-bold backdrop-blur-md transition-opacity duration-300`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 3600);
}

function copyTextSafe(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast('تم نسخ جدول المعلم للواتساب!', 'success')).catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); showToast('تم نسخ جدول المعلم للواتساب!', 'success'); }
  catch (e) { showToast('تعذر النسخ التلقائي', 'error'); }
  document.body.removeChild(ta);
}


// Stateless teacher-directory presentation helpers.
function renderTeacherDirectoryOverview(groups){const root=document.getElementById('teacher-group-overview');if(!root)return;root.innerHTML=groups.length?groups.map(group=>{const names=group.teachers.map(t=>SecurityUtils.escapeHtml(t.name)).join('، '),days=ExamConfig.EXAM_DATES_ORDER.map(date=>{const dayNames=group.teachers.filter(t=>(t.excludedDates||[]).includes(date)).map(t=>SecurityUtils.escapeHtml(t.name));return dayNames.length?`<p class="mt-1 text-[10px] text-slate-600"><b>${SecurityUtils.escapeHtml(ExamConfig.EXAM_DATES_LABELS[date]||date)}:</b> ${dayNames.join('، ')}</p>`:'';}).join('');return`<section class="rounded-2xl border border-white/15 bg-white/10 p-4 text-white shadow-lg"><div class="flex items-center justify-between gap-2"><b class="text-sm">${SecurityUtils.escapeHtml(group.label)}</b><span class="rounded-full bg-white/15 px-2 py-1 text-[10px]">${group.teachers.length} معلم</span></div><p class="mt-2 text-[10px] leading-5 text-slate-200">${names}</p><div class="mt-2 flex flex-wrap gap-1 text-[10px]"><span class="rounded-full bg-emerald-500/20 px-2 py-1">عماني ${group.teachers.filter(t=>t.nat==='عماني').length}</span><span class="rounded-full bg-amber-500/20 px-2 py-1">وافد ${group.teachers.filter(t=>t.nat==='وافد').length}</span><span class="rounded-full bg-rose-500/20 px-2 py-1">غير مؤكد ${group.teachers.filter(t=>t.nat==='غير محدد').length}</span></div>${days?`<div class="mt-3 border-t border-white/10 pt-2"><b class="text-[10px] text-teal-200">أيام التفريغ للتصحيح</b>${days}</div>`:'<p class="mt-3 text-[10px] text-slate-300">لم تحدد أيام التفريغ بعد.</p>'}</section>`;}).join(''):'<div class="rounded-2xl border border-dashed border-white/20 p-4 text-center text-xs text-slate-300">استورد دليل المدرسة لعرض الأسماء حسب الأقسام.</div>';}
function applyTeacherDirectoryGroupTheme(isLight = document.body.classList.contains('theme-light')) {
  const background = isLight ? '#e2e8f0' : '#164e63';
  const titleColor = isLight ? '#0f172a' : '#f1f5f9';
  const metaColor = isLight ? '#475569' : '#f1f5f9';
  // Use the table body's actual ID directly; do not depend on an ancestor
  // selector when the teacher panel is moved or reparented by the responsive shell.
  document.querySelectorAll('#tbody-manage-teachers tr.teacher-directory-group-heading').forEach(row => {
    // Set the shorthand and longhand: existing utility CSS applies a
    // background shorthand to the row, which can otherwise retain its
    // dark background even when individual cells have switched to light.
    row.style.setProperty('background', background, 'important');
    row.style.setProperty('background-color', background, 'important');
    row.querySelectorAll('td').forEach(cell => {
      cell.style.setProperty('background', background, 'important');
      cell.style.setProperty('background-color', background, 'important');
      cell.style.setProperty('color', titleColor, 'important');
      cell.querySelectorAll('b').forEach(node => node.style.setProperty('color', titleColor, 'important'));
      cell.querySelectorAll('span, div.mt-1').forEach(node => node.style.setProperty('color', metaColor, 'important'));
    });
  });
}


// Stateless teacher dropdown and dashboard KPI presentation helpers.
function populateSubjectDropdowns() {
  const subjectFilter = document.getElementById('t-filter-subject');
  const selectedSubject = subjectFilter.value || 'all';
  subjectFilter.innerHTML = '<option value="all">كل التخصصات</option>' + ExamConfig.SUBJECT_OPTIONS.map(s => `<option value="${SecurityUtils.escapeHtml(s)}">${SecurityUtils.escapeHtml(s)}</option>`).join('');
  if ([...subjectFilter.options].some(option => option.value === selectedSubject)) subjectFilter.value = selectedSubject;
  document.getElementById('t-filter-excuse').innerHTML = '<option value="all">كل أيام الاعتذار</option><option value="has">لديهم أيام اعتذار</option><option value="none">بدون أيام اعتذار</option>' + ExamConfig.EXAM_DATES_ORDER.map(date => `<option value="${SecurityUtils.escapeHtml(date)}">${SecurityUtils.escapeHtml(ExamConfig.EXAM_DATES_LABELS[date] || date)}</option>`).join('');
  document.getElementById('bulk-assign-subject').innerHTML = ExamConfig.SUBJECT_OPTIONS.map(s => `<option value="${SecurityUtils.escapeHtml(s)}">${SecurityUtils.escapeHtml(s)}</option>`).join('');
}

const commandKpiAnimationFrames = new WeakMap();

function setCommandKpiNumber(elementId, value, suffix = '') {
  const element = document.getElementById(elementId);
  const target = Number(value);
  if (!element) return;
  if (!Number.isFinite(target)) {
    const previousFrame = commandKpiAnimationFrames.get(element);
    if (previousFrame) cancelAnimationFrame(previousFrame);
    commandKpiAnimationFrames.delete(element);
    element.textContent = String(value);
    return;
  }
  const finalText = String(Math.round(target)) + suffix;
  const previousFrame = commandKpiAnimationFrames.get(element);
  if (previousFrame) cancelAnimationFrame(previousFrame);

  const reduceMotion = typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (element.dataset.commandKpiAnimated === 'true' || reduceMotion) {
    commandKpiAnimationFrames.delete(element);
    element.textContent = finalText;
    element.dataset.commandKpiAnimated = 'true';
    return;
  }

  element.dataset.commandKpiAnimated = 'true';
  const startedAt = performance.now();
  const duration = 820;
  const tick = now => {
    if (!element.isConnected) {
      commandKpiAnimationFrames.delete(element);
      return;
    }
    const progress = Math.min(1, Math.max(0, (now - startedAt) / duration));
    const eased = 1 - Math.pow(1 - progress, 3);
    element.textContent = String(Math.round(target * eased)) + suffix;
    if (progress < 1) {
      commandKpiAnimationFrames.set(element, requestAnimationFrame(tick));
    } else {
      commandKpiAnimationFrames.delete(element);
    }
  };
  commandKpiAnimationFrames.set(element, requestAnimationFrame(tick));
}
