(() => {
  'use strict';

  // Only the official GitHub Pages host may connect to the production exam-control service.
  // Local files, localhost, preview deployments, and forks fail closed.
  const IS_ISOLATED_PREVIEW = location.hostname !== "abudujana-school.github.io" || !/^\/student-absence-system(?:\/|$)/.test(location.pathname);
  const API_URL = 'https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/exam-control';
  const API_KEY = 'sb_publishable_xHm5_31UUMAQwpegIxhOTg_iiGdFLW5';
  const HOME_CARD_ID = 'examControlDashboardCard';
  const ADMIN_CARD_ID = 'examControlAdminCard';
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
    const alertsOpen = adminPanelIsOpen('sec-alerts');
    const securityOpen = adminPanelIsOpen('sec-security');
    if (!alertsOpen && !securityOpen) return;

    const freezePanel = document.getElementById('examFinalFreezePanel');
    const securityPanel = document.getElementById('examFinalSecurityPanel');
    try {
      const settings = await request('get_control_settings');
      const canAdmin = settings.can_admin === true;
      freezePanel?.classList.toggle('hidden', !alertsOpen || !canAdmin);
      securityPanel?.classList.toggle('hidden', !securityOpen || !canAdmin);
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
      const securityStatus = document.getElementById('examFinalSecurityStatus');
      if (securityStatus) securityStatus.textContent = 'إجراءات التصفير مرتبطة بقاعدة الكنترول المستقلة فقط، وتُسجل في سجل تدقيق خاص.';
    } catch (error) {
      freezePanel?.classList.add('hidden');
      securityPanel?.classList.add('hidden');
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
        }
      }
    } catch (error) {
      showToast(error.message || 'تعذر تغيير حالة قسم الاختبارات.', 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function resetExamControlData(kind) {
    const actions = {
      schedule: {
        action: 'reset_exam_schedule',
        phrase: 'تصفير جدول الاختبارات',
        title: 'تصفير جدول الامتحانات لجميع الصفوف والمعلمين',
        message: 'سيتم إفراغ جدول الامتحانات لجميع الصفوف وإلغاء تكليفات اللجان والأقفال والاحتياط المرتبط بها. ستبقى قائمة المراقبين وإعدادات المراحل ودليل معلمي المدرسة كما هي.'
      },
      observers: {
        action: 'reset_exam_observers',
        phrase: 'تصفير المراقبين',
        title: 'تصفير قائمة مراقبي الاختبارات النهائية',
        message: 'سيتم حذف قائمة المراقبين الخاصة بكنترول الاختبارات وتكليفاتهم وأقفالها فقط. لن يتم حذف أي معلم من دليل المدرسة، ولن يتغير جدول الامتحانات.'
      }
    };
    const item = actions[kind];
    if (!item) return;
    if (!window.confirm(item.title + '\\n\\n' + item.message + '\\n\\nهذا الإجراء لا يمكن التراجع عنه من داخل الكنترول.')) return;
    const typed = window.prompt('للتأكيد اكتب العبارة التالية كما هي:\\n' + item.phrase);
    if (typed !== item.phrase) {
      showToast('لم يتم تنفيذ التصفير؛ عبارة التأكيد غير مطابقة.', 'warning');
      return;
    }

    const status = document.getElementById('examFinalSecurityStatus');
    const controls = [...document.querySelectorAll('#examFinalSecurityPanel button')];
    controls.forEach(control => { control.disabled = true; });
    if (status) status.textContent = 'جارٍ تنفيذ العملية الذرية في قاعدة بيانات الكنترول...';
    try {
      const result = await request(item.action);
      if (result.ok !== true) throw new Error('لم يؤكد الخادم إتمام عملية التصفير.');
      const suffix = result.changed === false ? ' لم تكن هناك بيانات سابقة تحتاج إلى تصفير.' : ' تم تسجيل العملية وإصدار نسخة جديدة من بيانات الكنترول.';
      if (status) status.textContent = item.title + ' بنجاح.' + suffix;
      showToast(item.title + ' بنجاح.', 'success');
    } catch (error) {
      if (status) status.textContent = error.message || 'تعذر تنفيذ التصفير.';
      showToast(status?.textContent || 'تعذر تنفيذ التصفير.', 'error');
    } finally {
      controls.forEach(control => { control.disabled = false; });
    }
  }

  window.examControlToggleFreeze = toggleExamSectionFreeze;
  window.examControlResetAction = resetExamControlData;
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
      document.getElementById('sec-security'),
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