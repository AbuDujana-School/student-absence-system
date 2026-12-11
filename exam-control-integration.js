(() => {
  'use strict';

  // Only the official GitHub Pages host may connect to the production exam-control service.
  // Local files, localhost, preview deployments, and forks fail closed.
  const IS_ISOLATED_PREVIEW = location.hostname !== "abudujana-school.github.io" || !/^\/student-absence-system(?:\/|$)/.test(location.pathname);
  const API_URL = 'https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/exam-control';
  const API_KEY = 'sb_publishable_xHm5_31UUMAQwpegIxhOTg_iiGdFLW5';
  const HOME_CARD_ID = 'examControlDashboardCard';
  const ADMIN_CARD_ID = 'examControlAdminCard';
  const PERMISSION_PANEL_ID = 'examControlTeacherPermissionPanel';

  let accessCache = null;
  let accessPromise = null;
  let permissionLoadSequence = 0;
  const examControlSessionHandoffWindows = new Map();
  const EXAM_CONTROL_SESSION_REQUEST = 'abu-dujana:exam-control-session-request';
  const EXAM_CONTROL_SESSION_RESPONSE = 'abu-dujana:exam-control-session-response';
  const EXAM_CONTROL_BROADCAST_PREFIX = 'abu-dujana:exam-session:';

  function createSessionHandoffId() {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  }

  function appToken() {
    // Prefer the authenticated app's in-memory session bridge. This is essential
    // when sessionStorage is blocked but the school app remains authenticated.
    try {
      const token = typeof window.getExamControlSessionToken === 'function'
        ? window.getExamControlSessionToken()
        : '';
      if (/^[a-f0-9]{64}$/i.test(token || '')) return token;
    } catch (_) {}
    try { return sessionStorage.getItem('abuDujana_appSession') || ''; }
    catch (_) { return ''; }
  }

  function memoryOnlySessionToken() {
    let bridgedToken = '';
    try {
      bridgedToken = typeof window.getExamControlSessionToken === 'function'
        ? window.getExamControlSessionToken()
        : '';
    } catch (_) {}
    if (!/^[a-f0-9]{64}$/i.test(bridgedToken || '')) return '';

    try {
      const storedToken = sessionStorage.getItem('abuDujana_appSession') || '';
      return storedToken === bridgedToken ? '' : bridgedToken;
    } catch (_) {
      return bridgedToken;
    }
  }

  function openExamControl(mode) {
    const path = mode === 'admin'
      ? './exam-command.html?mode=admin'
      : './exam-command.html?mode=viewer';
    const token = memoryOnlySessionToken();
    if (!token) {
      window.location.href = path;
      return;
    }

    // A random one-time channel identifier travels in the URL fragment; the
    // authenticated token never enters the URL, browser history or referrer.
    // BroadcastChannel avoids browser-dependent window.opener restrictions.
    const popupName = 'exam-control-session-' + createSessionHandoffId();
    const handoffId = createSessionHandoffId();
    const channelName = EXAM_CONTROL_BROADCAST_PREFIX + handoffId;
    let channel = null;
    try {
      if (typeof BroadcastChannel === 'function') channel = new BroadcastChannel(channelName);
    } catch (_) {}

    const child = window.open('about:blank', popupName);
    if (!child) {
      channel?.close();
      if (typeof window.showToast === 'function') {
        window.showToast('المتصفح منع فتح نافذة الكنترول. اسمح بفتح نافذة لهذا الموقع ثم أعد المحاولة.', 'warning');
      }
      return;
    }

    // Keep the exact child-window capability for the opener fallback too.
    const handoffExpiresAt = Date.now() + 30000;
    const handoffRecord = { token, expiresAt: handoffExpiresAt, cleanupTimer: null };
    examControlSessionHandoffWindows.set(child, handoffRecord);
    handoffRecord.cleanupTimer = setTimeout(() => {
      examControlSessionHandoffWindows.delete(child);
    }, 30000);

    if (channel) {
      let consumed = false;
      const expiresAt = Date.now() + 30000;
      const expiryTimer = setTimeout(() => {
        if (!consumed) {
          consumed = true;
          channel.close();
        }
      }, 30000);
      channel.onmessage = event => {
        if (consumed || expiresAt <= Date.now() ||
            event.data?.type !== EXAM_CONTROL_SESSION_REQUEST ||
            !/^[a-z0-9-]{8,64}$/i.test(String(event.data?.requestId || ''))) return;
        consumed = true;
        clearTimeout(expiryTimer);
        clearTimeout(handoffRecord.cleanupTimer);
        examControlSessionHandoffWindows.delete(child);
        channel.postMessage({
          type: EXAM_CONTROL_SESSION_RESPONSE,
          requestId: String(event.data.requestId),
          token
        });
        // Allow the queued BroadcastChannel response to dispatch before closing.
        setTimeout(() => channel.close(), 1000);
      };
      try {
        const destination = new URL(path, window.location.href);
        destination.hash = 'exam-session=' + handoffId;
        child.location.replace(destination.href);
      } catch (_) {
        clearTimeout(expiryTimer);
        consumed = true;
        channel.close();
        try { child.close(); } catch (_) {}
        if (typeof window.showToast === 'function') {
          window.showToast('تعذر فتح نافذة الكنترول الآمنة. أعد المحاولة من التطبيق.', 'error');
        }
      }
      return;
    }

    // Legacy fallback for browsers without BroadcastChannel support.
    try {
      child.location.replace(new URL(path, window.location.href).href);
    } catch (_) {
      examControlSessionHandoffWindows.delete(child);
      try { child.close(); } catch (_) {}
      if (typeof window.showToast === 'function') {
        window.showToast('تعذر فتح نافذة الكنترول الآمنة. أعد المحاولة من التطبيق.', 'error');
      }
    }
  }

  window.addEventListener('message', event => {
    if (event.origin !== window.location.origin ||
        event.data?.type !== EXAM_CONTROL_SESSION_REQUEST ||
        !event.source) return;
    const handoff = examControlSessionHandoffWindows.get(event.source);
    if (!handoff) return;
    examControlSessionHandoffWindows.delete(event.source);
    clearTimeout(handoff.cleanupTimer);
    if (handoff.expiresAt <= Date.now() || !/^[a-f0-9]{64}$/i.test(handoff.token || '')) return;
    event.source.postMessage({
      type: EXAM_CONTROL_SESSION_RESPONSE,
      requestId: String(event.data.requestId || ''),
      token: handoff.token
    }, event.origin);
  });

  async function request(action, fields = {}) {
    if (IS_ISOLATED_PREVIEW) {
      const error = new Error('كنترول الاختبارات غير متاح في المعاينة المعزولة؛ لم يتم الاتصال بالبيانات الرسمية.');
      error.status = 503;
      throw error;
    }
    const token = appToken();
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      const error = new Error('يلزم تسجيل الدخول إلى تطبيق المدرسة أولاً.');
      error.status = 401;
      throw error;
    }
    let response;
    try {
      response = await fetch(API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: API_KEY,
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ action, ...fields }),
        cache: 'no-store'
      });
    } catch (_) {
      const error = new Error('تعذر الاتصال بخدمة صلاحيات كنترول الاختبارات.');
      error.status = 0;
      throw error;
    }
    let data = {};
    try { data = await response.json(); } catch (_) {}
    if (!response.ok) {
      const error = new Error(data.error || 'تعذر التحقق من صلاحية كنترول الاختبارات.');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function getAccess(force = false) {
    // Share one in-flight request even when several modal observers fire together.
    if (accessPromise) return accessPromise;
    if (accessCache && !force) return accessCache;
    accessPromise = request('get_access').then((data) => {
      accessCache = data;
      return data;
    }).catch((error) => {
      accessCache = null;
      throw error;
    }).finally(() => { accessPromise = null; });
    return accessPromise;
  }

  function createExamCard({ id, title, description, admin = false }) {
    const card = document.createElement('button');
    card.type = 'button';
    card.id = id;
    card.className = 'hero-card relative overflow-hidden rounded-[2.5rem] p-8 text-right text-white shadow-2xl border cursor-pointer group flex flex-col justify-between min-h-[240px]';
    card.style.cssText = admin
      ? 'background:linear-gradient(135deg,#12394b 0%,#0f766e 55%,#123d36 100%);border-color:rgba(45,212,191,.42)'
      : 'background:linear-gradient(135deg,#0b2940 0%,#075985 52%,#0f766e 100%);border-color:rgba(125,211,252,.45)';
    card.innerHTML = `
      <span class="absolute -left-8 -top-10 h-36 w-36 rounded-full pointer-events-none" style="background:rgba(255,255,255,.10);filter:blur(28px)"></span>
      <span class="relative z-10 flex items-start justify-between gap-3">
        <span class="flex h-16 w-16 items-center justify-center rounded-3xl border border-white/20 text-3xl shadow-inner" style="background:rgba(255,255,255,.14)"><i class="fa-solid fa-graduation-cap"></i></span>
        <span class="rounded-xl border border-white/20 px-3 py-1.5 text-[10px] font-black" style="background:rgba(255,255,255,.10)">${admin ? 'إدارة وتحكم' : 'اختبارات نهاية الفصل'}</span>
      </span>
      <span class="relative z-10 mt-6 block">
        <span class="block text-3xl font-black text-white mb-2">${title}</span>
        <span class="block text-xs font-semibold leading-6" style="color:#d9f5f3">${description}</span>
      </span>
      <span class="relative z-10 mt-6 flex items-center justify-between border-t border-white/15 pt-4 text-xs font-extrabold" style="color:#ccfbf1">
        <span>${admin ? 'فتح لوحة إدارة الكنترول' : 'عرض لجان الاختبارات'}</span>
        <span class="flex h-9 w-9 items-center justify-center rounded-full" style="background:rgba(255,255,255,.18)"><i class="fa-solid fa-arrow-left"></i></span>
      </span>`;
    card.addEventListener('click', () => openExamControl('viewer'));
    return card;
  }

  function installHomeCard() {
    const dashboard = document.getElementById('dashboardSelectionView');
    if (!dashboard) return;
    const existingCards = [...document.querySelectorAll('[id="' + HOME_CARD_ID + '"]')];
    if (existingCards.length > 1) existingCards.slice(1).forEach(card => card.remove());
    if (existingCards.length === 1 && dashboard.contains(existingCards[0])) return;
    existingCards.forEach(card => card.remove());
    const grid = dashboard.querySelector('.grid.grid-cols-1.md\\:grid-cols-2.lg\\:grid-cols-3') || dashboard.querySelector('.grid');
    if (!grid) return;
    const card = createExamCard({
      id: HOME_CARD_ID,
      title: 'الاختبارات النهائية',
      description: 'عرض لجان الاختبارات والمواد ومواعيدها وأسماء المراقبين.'
    });
    const substitutionCard = document.getElementById('substitutionDashboardCard');
    if (substitutionCard && substitutionCard.parentElement === grid) substitutionCard.insertAdjacentElement('afterend', card);
    else grid.appendChild(card);
  }

  function installAdminCard() {
    const menuHome = document.getElementById('tab-dashboard');
    const grid = menuHome?.parentElement;
    if (!grid) return;
    const existingCards = [...document.querySelectorAll('[id="' + ADMIN_CARD_ID + '"]')];
    if (existingCards.length > 1) existingCards.slice(1).forEach(card => card.remove());
    if (existingCards.length === 1 && grid.contains(existingCards[0])) return;
    existingCards.forEach(card => card.remove());
    const card = document.createElement('button');
    card.type = 'button';
    card.id = ADMIN_CARD_ID;
    card.className = 'admin-tab menu-tab-btn flex items-center justify-center gap-2 p-3 rounded-xl border border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-800 shadow-sm font-bold text-slate-700 dark:text-white hover:border-teal-400 transition-all';
    card.innerHTML = '<i class="fa-solid fa-graduation-cap text-teal-600"></i><span>كنترول الاختبارات النهائية</span><small class="block text-[10px] font-bold text-teal-700">إدارة جدول الاختبارات الرسمي</small>';
    card.addEventListener('click', () => openExamControl('admin'));
    const timetable = document.getElementById('tab-timetable');
    if (timetable && timetable.parentElement === grid) timetable.insertAdjacentElement('afterend', card);
    else grid.appendChild(card);
  }

  function installTeacherPermissionPanel() {
    const modal = document.getElementById('teacherPermissionsModal');
    const shell = modal?.firstElementChild;
    if (!shell || document.getElementById(PERMISSION_PANEL_ID)) return;
    const panel = document.createElement('section');
    panel.id = PERMISSION_PANEL_ID;
    panel.className = 'hidden rounded-2xl border-2 border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 p-4 space-y-3';
    panel.innerHTML = `
      <div class="flex items-center gap-2 text-sky-950 dark:text-sky-100">
        <i class="fa-solid fa-graduation-cap text-sky-600"></i>
        <b class="text-sm">صلاحيات كنترول الاختبارات النهائية</b>
      </div>
      <p class="text-[11px] leading-6 text-sky-900 dark:text-sky-200">هذه الصلاحيات مستقلة عن صلاحيات المدرسة العامة، وتحفظ في سجل خاص بالكنترول. لا تمنح أو تسحب أي صلاحية للغياب أو السلوكيات أو الطلاب.</p>
      <label class="flex items-start gap-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-white/80 dark:bg-slate-900/70 p-3 cursor-pointer">
        <input id="examTeacherCanView" type="checkbox" class="mt-1 h-4 w-4 accent-sky-600">
        <span><b class="block text-xs text-slate-800 dark:text-white">👁️ الاطلاع على الاختبارات النهائية</b><small class="block mt-1 text-[10px] leading-5 text-slate-500 dark:text-slate-300">إظهار أيقونة الاختبارات النهائية في الشاشة الرئيسية والسماح بالاطلاع والطباعة فقط.</small></span>
      </label>
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-sky-200 dark:border-sky-800 pt-3">
        <span id="examTeacherPermissionStatus" class="text-[10px] font-bold text-slate-500 dark:text-slate-300" aria-live="polite">يتم تحميل صلاحيات الكنترول...</span>
        <button id="examTeacherPermissionSave" type="button" class="rounded-xl bg-sky-700 hover:bg-sky-800 text-white px-4 py-2 text-xs font-extrabold shadow">حفظ صلاحيات الكنترول</button>
      </div>`;
    const footer = [...shell.children].find(child => child.classList?.contains('flex') && child.classList?.contains('justify-end'));
    if (footer) shell.insertBefore(panel, footer);
    else shell.appendChild(panel);

    panel.querySelector('#examTeacherPermissionSave').addEventListener('click', saveTeacherExamAccess);
  }

  async function loadTeacherExamAccess() {
    const panel = document.getElementById(PERMISSION_PANEL_ID);
    if (!panel) return;
    const access = accessCache || await getAccess();
    panel.classList.toggle('hidden', access.is_general_admin !== true);
    if (access.is_general_admin !== true) return;

    const name = document.getElementById('permTeacherName')?.textContent?.trim() || '';
    const status = panel.querySelector('#examTeacherPermissionStatus');
    const view = panel.querySelector('#examTeacherCanView');
    const button = panel.querySelector('#examTeacherPermissionSave');
    if (!name) return;
    const sequence = ++permissionLoadSequence;
    status.textContent = 'جارٍ تحميل الصلاحيات المستقلة...';
    button.disabled = true;
    try {
      const result = await request('get_teacher_access', { principal_name: name });
      if (sequence !== permissionLoadSequence) return;
      view.checked = result.can_view === true;
      status.textContent = result.can_view ? 'يملك صلاحية الاطلاع والطباعة فقط' : 'لا يملك صلاحية للكنترول';
    } catch (error) {
      if (sequence !== permissionLoadSequence) return;
      status.textContent = error.message || 'تعذر تحميل صلاحيات الكنترول.';
    } finally {
      if (sequence === permissionLoadSequence) button.disabled = false;
    }
  }

  async function saveTeacherExamAccess() {
    const panel = document.getElementById(PERMISSION_PANEL_ID);
    if (!panel) return;
    const access = accessCache || await getAccess();
    if (access.is_general_admin !== true) return;
    const name = document.getElementById('permTeacherName')?.textContent?.trim() || '';
    if (!name) return;
    const view = panel.querySelector('#examTeacherCanView').checked;
    const button = panel.querySelector('#examTeacherPermissionSave');
    const status = panel.querySelector('#examTeacherPermissionStatus');
    button.disabled = true;
    status.textContent = 'جارٍ حفظ الصلاحيات في سجل الكنترول المستقل...';
    try {
      const result = await request('update_teacher_access', {
        principal_name: name,
        can_view: view,
        can_manage: false
      });
      status.textContent = result.can_view ? 'تم منح صلاحية الاطلاع والطباعة فقط.' : 'تم إلغاء صلاحية الاطلاع على الكنترول.';
      if (typeof window.showToast === 'function') window.showToast('تم حفظ صلاحيات كنترول الاختبارات دون تغيير صلاحيات المدرسة.', 'success');
    } catch (error) {
      status.textContent = error.message || 'تعذر حفظ صلاحيات الكنترول.';
      if (typeof window.showToast === 'function') window.showToast(status.textContent, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function refreshAccessUI() {
    const dashboard = document.getElementById('dashboardSelectionView');
    const adminModal = document.getElementById('adminModal');
    const permissionsModal = document.getElementById('teacherPermissionsModal');
    const needsAccess = dashboard && !dashboard.classList.contains('hidden') ||
      adminModal && !adminModal.classList.contains('hidden') ||
      permissionsModal && !permissionsModal.classList.contains('hidden');
    if (!needsAccess) return;

    try {
      const access = await getAccess(true);
      if (dashboard && !dashboard.classList.contains('hidden')) {
        const existing = document.getElementById(HOME_CARD_ID);
        if (access.can_view === true) installHomeCard();
        else existing?.remove();
      }
      if (adminModal && !adminModal.classList.contains('hidden')) {
        const existing = document.getElementById(ADMIN_CARD_ID);
        if (access.can_manage === true) installAdminCard();
        else existing?.remove();
      }
      if (permissionsModal && !permissionsModal.classList.contains('hidden')) {
        installTeacherPermissionPanel();
        await loadTeacherExamAccess();
      }
    } catch (_) {
      document.getElementById(HOME_CARD_ID)?.remove();
      document.getElementById(ADMIN_CARD_ID)?.remove();
      document.getElementById(PERMISSION_PANEL_ID)?.classList.add('hidden');
    }
  }

  function start() {
    const home = document.getElementById('dashboardSelectionView');
    const admin = document.getElementById('adminModal');
    const permissions = document.getElementById('teacherPermissionsModal');
    const observer = new MutationObserver(() => { refreshAccessUI(); });
    [home, admin, permissions].filter(Boolean).forEach(target => {
      observer.observe(target, { attributes: true, attributeFilter: ['class'] });
    });
    if (permissions) installTeacherPermissionPanel();
    refreshAccessUI();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();