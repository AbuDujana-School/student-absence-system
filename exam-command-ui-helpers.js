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
