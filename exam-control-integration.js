(() => {
  'use strict';

  // Only the official GitHub Pages host may connect to the production exam-control service.
  // Local files, localhost, preview deployments, and forks fail closed.
  const IS_ISOLATED_PREVIEW = location.hostname !== "abudujana-school.github.io" || !/^\/student-absence-system(?:\/|$)/.test(location.pathname);
  const API_URL = 'https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/exam-control';
  const API_KEY = 'sb_publishable_xHm5_31UUMAQwpegIxhOTg_iiGdFLW5';
  const HOME_CARD_ID = 'examControlDashboardCard';
  const ADMIN_CARD_ID = 'examControlAdminCard';
  const HOME_PRINT_CARD_ID = 'examControlPrintCenterCard';
  let accessCache = null;
  let accessPromise = null;
  let permissionSyncPromise = null;
  let homeAccessWasGranted = false;
  let homeAccessNeedsRecheck = false;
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

  function openExamControl(mode, openPrintCenter = false) {
    const path = mode === 'admin'
      ? './exam-command.html?mode=admin' + (openPrintCenter ? '&openPrintCenter=1' : '')
      : './exam-command.html?mode=viewer' + (openPrintCenter ? '&openPrintCenter=1' : '');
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
    card.style.cssText = (admin
      ? 'background:linear-gradient(135deg,#12394b 0%,#0f766e 55%,#123d36 100%);border-color:rgba(45,212,191,.42)'
      : 'background:linear-gradient(135deg,#0b2940 0%,#075985 52%,#0f766e 100%);border-color:rgba(125,211,252,.45)') +
      ';font-family:"IBM Plex Sans Arabic",Arial,sans-serif';
    card.innerHTML = `
      <span class="absolute -left-8 -top-10 h-36 w-36 rounded-full pointer-events-none" style="background:rgba(255,255,255,.10);filter:blur(28px)"></span>
      <span class="relative z-10 flex items-start justify-between gap-3">
        <span class="flex h-16 w-16 items-center justify-center rounded-3xl border border-white/20 text-3xl shadow-inner" style="background:rgba(255,255,255,.14)"><i class="fa-solid fa-graduation-cap"></i></span>
        <span class="rounded-xl border border-white/20 px-3 py-2 text-sm font-bold" style="background:rgba(255,255,255,.10)">${admin ? 'إدارة الكنترول' : 'الاختبارات النهائية'}</span>
      </span>
      <span class="relative z-10 mt-6 block">
        <span class="block text-3xl font-black text-white mb-2">${title}</span>
        ${description ? '<span class="block text-base font-semibold leading-7" style="color:#e1f2f3">' + description + '</span>' : ''}
      </span>
      <span class="relative z-10 mt-6 flex items-center justify-between border-t border-white/15 pt-4 text-base font-bold" style="color:#e1f5ef">
        <span>${admin ? 'فتح لوحة إدارة الكنترول' : 'استعراض لجان الاختبارات'}</span>
        <span class="flex h-10 w-10 items-center justify-center rounded-full" style="background:rgba(255,255,255,.18)"><i class="fa-solid fa-arrow-left"></i></span>
      </span>`;
    card.addEventListener('click', () => openExamControl('viewer'));
    return card;
  }

  function installHomePrintCard(grid, afterCard) {
    if (!grid) return;
    let card = document.getElementById(HOME_PRINT_CARD_ID);
    if (!card) {
      card = document.createElement('button');
      card.type = 'button';
      card.id = HOME_PRINT_CARD_ID;
      card.className = 'hero-card relative overflow-hidden rounded-[2.5rem] p-7 text-right text-white shadow-xl border cursor-pointer group flex flex-col justify-between min-h-[190px]';
      card.style.cssText = 'background:linear-gradient(135deg,#12394b 0%,#075985 55%,#0f766e 100%);border-color:rgba(125,211,252,.45);font-family:"IBM Plex Sans Arabic",Arial,sans-serif';
      card.innerHTML = '<span class="flex items-center justify-between gap-3"><span class="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/20 text-2xl" style="background:rgba(255,255,255,.14)"><i class="fa-solid fa-print"></i></span><span class="rounded-xl border border-white/20 px-3 py-2 text-sm font-bold" style="background:rgba(255,255,255,.10)">الاختبارات النهائية</span></span>' +
        '<span class="mt-5 block"><span class="block text-2xl font-black text-white">مركز الطباعة</span><span class="mt-1 block text-sm font-semibold" style="color:#e1f2f3">معاينة وطباعة الكشوف الرسمية</span></span>' +
        '<span class="mt-4 flex items-center justify-between border-t border-white/15 pt-3 text-sm font-bold" style="color:#e1f5ef"><span>فتح مركز الطباعة</span><i class="fa-solid fa-arrow-left"></i></span>';
      card.addEventListener('click', () => openExamControl('viewer', true));
    }
    if (!grid.contains(card)) {
      if (afterCard && afterCard.parentElement === grid) afterCard.insertAdjacentElement('afterend', card);
      else grid.appendChild(card);
    }
  }

  function installHomeCard() {
    const dashboard = document.getElementById('dashboardSelectionView');
    if (!dashboard) return;
    const existingCards = [...document.querySelectorAll('[id="' + HOME_CARD_ID + '"]')];
    if (existingCards.length > 1) existingCards.slice(1).forEach(card => card.remove());
    if (existingCards.length === 1 && dashboard.contains(existingCards[0])) {
      installHomePrintCard(existingCards[0].parentElement, existingCards[0]);
      return;
    }
    existingCards.forEach(card => card.remove());
    const grid = dashboard.querySelector('.grid.grid-cols-1.md\\:grid-cols-2.lg\\:grid-cols-3') || dashboard.querySelector('.grid');
    if (!grid) return;
    const card = createExamCard({
      id: HOME_CARD_ID,
      title: 'الاختبارات النهائية',
      description: ''
    });
    const substitutionCard = document.getElementById('substitutionDashboardCard');
    if (substitutionCard && substitutionCard.parentElement === grid) substitutionCard.insertAdjacentElement('afterend', card);
    else grid.appendChild(card);
    installHomePrintCard(grid, card);
  }

  function adminPanelIsOpen(id) {
    const element = document.getElementById(id);
    return !!element && !element.classList.contains('hidden');
  }

  function showToast(message, tone = 'info') {
    if (typeof window.showToast === 'function') {
      window.showToast(message, tone);
      return;
    }
    const status = document.getElementById('examFinalAdminActionStatus');
    if (status) status.textContent = message;
  }

  async function syncLegacyTeacherExamPermissions() {
    const modal = document.getElementById('teacherPermissionsModal');
    if (!modal || modal.classList.contains('hidden')) return;
    const name = document.getElementById('permTeacherName')?.textContent?.trim() || '';
    const view = document.getElementById('perm_p_examFinalView');
    const control = document.getElementById('perm_p_examFinalControl');
    if (!name || !view || !control) return;
    const needsLegacyLoad = view.dataset.examNeedsLegacy === 'true' || control.dataset.examNeedsLegacy === 'true';
    if (!needsLegacyLoad || (view.dataset.examLegacyLoaded === 'true' && control.dataset.examLegacyLoaded === 'true')) return;
    if (permissionSyncPromise) return permissionSyncPromise;

    permissionSyncPromise = (async () => {
      try {
        const legacy = await request('get_teacher_access', { principal_name: name });
        if (!modal.isConnected || modal.classList.contains('hidden') ||
            document.getElementById('permTeacherName')?.textContent?.trim() !== name) return;
        if (view.dataset.examNeedsLegacy === 'true') view.checked = legacy.can_view === true || legacy.can_manage === true;
        if (control.dataset.examNeedsLegacy === 'true') control.checked = legacy.can_manage === true;
        view.dataset.examLegacyLoaded = 'true';
        control.dataset.examLegacyLoaded = 'true';
      } catch (error) {
        if (modal.isConnected && !modal.classList.contains('hidden') &&
            document.getElementById('permTeacherName')?.textContent?.trim() === name) {
          view.dataset.examLegacyLoadError = error.message || 'تعذر تحميل الصلاحية السابقة.';
          control.dataset.examLegacyLoadError = view.dataset.examLegacyLoadError;
          showToast('تعذر تحميل صلاحية الكنترول السابقة لهذا المعلم. لم تُغيّر أي صلاحية.', 'error');
        }
      } finally {
        permissionSyncPromise = null;
        const currentName = document.getElementById('permTeacherName')?.textContent?.trim() || '';
        if (modal.isConnected && !modal.classList.contains('hidden') && currentName && currentName !== name) {
          Promise.resolve().then(syncLegacyTeacherExamPermissions);
        }
      }
    })();
    return permissionSyncPromise;
  }

  async function refreshAdminPanels() {
    // The school app retains only the emergency freeze/unfreeze switch in Alerts.
    // Destructive Exam Control reset actions live inside the isolated module admin page.
    const alertsOpen = adminPanelIsOpen('sec-alerts');
    if (!alertsOpen) return;

    const freezePanel = document.getElementById('examFinalFreezePanel');
    try {
      const settings = await request('get_control_settings');
      const canAdmin = settings.can_admin === true;
      freezePanel?.classList.toggle('hidden', !canAdmin);
      if (!canAdmin) return;

      const frozen = settings.is_frozen === true;
      const state = document.getElementById('examFinalFreezeStatus');
      const button = document.getElementById('examFinalFreezeButton');
      if (state) {
        state.textContent = frozen
          ? 'القسم مجمّد حالياً. لا يظهر لأي مستخدم، ولا يعمل رابط مباشر إليه.'
          : 'القسم نشط ويظهر للمستخدمين وفق الصلاحيات الممنوحة لهم.';
      }
      if (button) {
        button.dataset.frozen = frozen ? 'true' : 'false';
        button.textContent = frozen ? 'إعادة تفعيل قسم الاختبارات' : 'تجميد قسم الاختبارات النهائية';
        button.className = frozen
          ? 'rounded-2xl bg-emerald-700 hover:bg-emerald-800 px-5 py-3 text-xs font-black text-white shadow'
          : 'rounded-2xl bg-rose-700 hover:bg-rose-800 px-5 py-3 text-xs font-black text-white shadow';
      }
    } catch (error) {
      freezePanel?.classList.add('hidden');
      const state = document.getElementById('examFinalFreezeStatus');
      if (state) state.textContent = error.message || 'تعذر تحميل إعدادات إدارة الاختبارات.';
    }
  }

  async function toggleExamSectionFreeze() {
    const button = document.getElementById('examFinalFreezeButton');
    if (!button || button.disabled) return;
    const currentlyFrozen = button.dataset.frozen === 'true';
    const nextFrozen = !currentlyFrozen;
    const confirmation = nextFrozen
      ? 'سيختفي قسم الاختبارات النهائية عن جميع المستخدمين، بما فيهم المدير العام، وسيرفض النظام فتحه عبر الرابط المباشر. هل تريد التجميد؟'
      : 'سيعاد إظهار قسم الاختبارات حسب صلاحيات المستخدمين السابقة. هل تريد إعادة التفعيل؟';
    if (!window.confirm(confirmation)) return;

    button.disabled = true;
    try {
      const result = await request('set_control_frozen', { is_frozen: nextFrozen });
      if (result.ok !== true) throw new Error('لم يؤكد الخادم تغيير حالة القسم.');
      showToast(nextFrozen ? 'تم تجميد قسم الاختبارات النهائية.' : 'تمت إعادة تفعيل قسم الاختبارات النهائية.', 'success');
      await refreshAdminPanels();
      accessCache = null;
      await refreshAccessUI();
      if (nextFrozen) {
        const dashboard = document.getElementById('dashboardSelectionView');
        if (dashboard && !dashboard.classList.contains('hidden')) {
          document.getElementById(HOME_CARD_ID)?.remove();
        document.getElementById(HOME_PRINT_CARD_ID)?.remove();
          document.getElementById(HOME_PRINT_CARD_ID)?.remove();
        }
      }
    } catch (error) {
      showToast(error.message || 'تعذر تغيير حالة قسم الاختبارات.', 'error');
    } finally {
      button.disabled = false;
    }
  }

  window.examControlToggleFreeze = toggleExamSectionFreeze;
  window.examControlRefreshAdminPanels = refreshAdminPanels;
  window.examControlLoadLegacyTeacherPermissions = syncLegacyTeacherExamPermissions;
  async function refreshHomeCard(installWhenAllowed = true) {
    const dashboard = document.getElementById('dashboardSelectionView');
    if (!dashboard || dashboard.classList.contains('hidden') || document.visibilityState === 'hidden') return;
    // Recheck an existing grant, or a session that first loaded while the
    // module was frozen. Ordinary users without access are not polled.
    if (!installWhenAllowed && !document.getElementById(HOME_CARD_ID) &&
        !homeAccessWasGranted && !homeAccessNeedsRecheck) return;
    try {
      const access = await getAccess(true);
      if (access.can_view === true) {
        homeAccessWasGranted = true;
        homeAccessNeedsRecheck = false;
        installHomeCard();
      } else {
        homeAccessWasGranted = false;
        homeAccessNeedsRecheck = false;
        document.getElementById(HOME_CARD_ID)?.remove();
      }
    } catch (error) {
      if (error.status === 423) {
        // Keep only the minimal access check alive during a global freeze so
        // an entitled tab can restore its entry after the administrator unfreezes.
        homeAccessNeedsRecheck = true;
      } else if (error.status === 401 || error.status === 403) {
        homeAccessWasGranted = false;
        homeAccessNeedsRecheck = false;
      }
      document.getElementById(HOME_CARD_ID)?.remove();
    }
  }

  async function refreshAccessUI() {
    await refreshHomeCard(true);
    // The former Control Panel shortcut and injected permission panel are retired.
    document.getElementById(ADMIN_CARD_ID)?.remove();
    document.getElementById('examControlTeacherPermissionPanel')?.remove();
    await syncLegacyTeacherExamPermissions();
    await refreshAdminPanels();
  }

  function start() {
    const observed = [
      document.getElementById('dashboardSelectionView'),
      document.getElementById('sec-alerts'),
      document.getElementById('teacherPermissionsModal')
    ].filter(Boolean);
    const observer = new MutationObserver(() => { refreshAccessUI(); });
    observed.forEach(target => observer.observe(target, {
      attributes: true,
      attributeFilter: ['class']
    }));
    window.addEventListener('focus', refreshAccessUI);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refreshAccessUI();
    });
    // A freeze initiated by another administrator removes the stale home entry
    // within one minute. Only an active dashboard with the entry is rechecked.
    window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshHomeCard(false);
    }, 60000);
    refreshAccessUI();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();