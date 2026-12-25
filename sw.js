// 2026-12-23: refresh the exam command shell for reserve specialty labels and period-based floor monitors.
// 2026-12-15: remove the two legacy general reports; retain the independent official print outputs.
const CACHE_NAME = 'abudujana-app-v397';
const APP_SHELL = [
  './',
  './index.html',

  './manifest.webmanifest',
  './logo.png',
  './sw.js',
  './teacher-lesson-notifications.js?v=20261202-8',
  './teacher-attendance-compliance-data.js?v=20261129-server-attendance-1',
  './teacher-attendance-compliance.js?v=20261129-independent-admin-1',
  './admin-comprehensive-absence-report-data.js?v=20261129-range-reader-2',
  './exam-control-integration.js?v=20261215-home-exam-card-only-1',
  './exam-command.html',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png'
];
const STARTUP_ASSETS = [
  './pearl-emerald-royale.css?v=20261220-dashboard-palette-2',
  './assets/1796025364571.jpeg',
  './logo.png'
];
// Standalone Exam Control assets must be available offline, including rules, views, cloud session management and synchronization.
const EXAM_CONTROL_ASSETS = [
  './exam-command.css?v=20261221-reserve-toast-layer-1',
  './exam-command-core.js?v=20261214-science-directory-1',
  './exam-command-date-utils.js?v=20261212-date-utils-2',
  './exam-command-rules.js?v=20261221-manager-selected-release-dates-1',
  './exam-command-viewer.js?v=20261216-committee-overrides-1',
  './exam-command-reports.js?v=20261218-grade12-paid-print-1',
  './exam-command-print-center.js?v=20261225-correction-green-preview-recovery-2',
  './exam-command-pdf-export.js?v=20261225-pdf-export-1',
  './assets/vendor/jsafa-pdf-0.1.1.umd.js?v=20261225-pdf-engine-1',
  './assets/vendor/pdf-lib-1.17.1.min.js?v=20261225-pdf-engine-1',
  './assets/fonts/noto-sans-arabic-pdf/NotoSansArabic-Regular.ttf',
  './assets/fonts/noto-sans-arabic-pdf/NotoSansArabic-Bold.ttf',
  './assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-500-normal.woff2?v=20261218-noto-local-1',
  './assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-600-normal.woff2?v=20261218-noto-local-1',
  './assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-700-normal.woff2?v=20261218-noto-local-1',
  './assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-800-normal.woff2?v=20261218-noto-local-1',
  './assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-500-normal.woff2?v=20261218-noto-local-1',
  './assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-600-normal.woff2?v=20261218-noto-local-1',
  './assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-700-normal.woff2?v=20261218-noto-local-1',
  './assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-800-normal.woff2?v=20261218-noto-local-1',
  './exam-command-allocation.js?v=20261219-release-independent-fairness-1',
  './exam-command-fairness.js?v=20261212-fairness-1',
  './exam-command-ui-helpers.js?v=20261219-subject-release-dates-1',
  './exam-command-dashboard.js?v=20261218-render-reuse-1',
  './exam-command-results-view.js?v=20261216-committee-overrides-1',
  './exam-command-management-view.js?v=20261219-teacher-release-groups-2',
  './exam-command-dialog-views.js?v=20261217-cross-day-exchange-2',
  './exam-command-cloud.js?v=20261222-cross-duty-rotation-1',
  './exam-command-print-gates.js?v=20261214-unconditional-print-2',
  './exam-command-distribution-manager.js?v=20261221-daily-free-candidates-1',
  './exam-command-assignment-movement-engine.js?v=20261222-cross-duty-rotation-1',
  './exam-command-interactive-editor.js?v=20261222-cross-duty-rotation-2',
  './exam-command-floor-monitor-manager.js?v=20261224-floor-monitor-reserve-checklist-1',
  './exam-command-reserve-manager.js?v=20261221-reserve-independent-save-1',
  './exam-command-special-committee.js?v=20261218-special-session-overlap-3'
];
const RUNTIME_CACHE = 'abudujana-static-v255';
function fetchWithTimeout(request, timeoutMs = 7000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { cache: 'no-store', signal: controller.signal })
    .finally(() => clearTimeout(timeoutId));
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // Finish the bounded shell-precache phase before activating this release.
    // skipWaiting belongs to the install lifetime; calling it outside waitUntil
    // allowed activation to race the cache preparation on slower iPhones.
    try {
      const appShellPrecache = (async () => {
        const cache = await caches.open(CACHE_NAME);
        // Bypass the browser HTTP cache for the document shell on each release.
        // This prevents an installed PWA from recaching yesterday's index.html.
        const shellRequests = APP_SHELL.map(path => {
          if (!['./', './index.html', './exam-command.html'].includes(path)) return path;
          return new Request(new URL(path, self.registration.scope), { cache: 'reload' });
        });
        await cache.addAll(shellRequests);
        // External CDN and backend requests are deliberately not precached.
        // They remain normal browser network requests and are never intercepted here.
      })();
      const startupAssetPrecache = (async () => {
        // The login artwork and emblem are fetched before the user can interact.
        // Store them in the runtime cache actually read by the static fetch route.
        const cache = await caches.open(RUNTIME_CACHE);
        await cache.addAll(STARTUP_ASSETS);
      })();
      const examControlAssetPrecache = (async () => {
        // CSS requests use network-first with this same runtime cache as the
        // offline fallback, so precache the extracted stylesheet separately.
        const cache = await caches.open(RUNTIME_CACHE);
        await cache.addAll(EXAM_CONTROL_ASSETS);
      })();
      await Promise.race([
        Promise.all([
          appShellPrecache.catch(error => { console.error('App shell precache failed:', error); }),
          startupAssetPrecache.catch(error => { console.error('Login artwork precache failed:', error); }),
          examControlAssetPrecache.catch(error => { console.error('Exam Control offline asset precache failed:', error); })
        ]),
        new Promise(resolve => setTimeout(resolve, 12000))
      ]);
    } catch (error) {
      console.error('App shell precache failed:', error);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // Cache Storage is shared by all apps on an origin. Remove only this
    // school's retired cache namespaces; never delete unrelated app caches.
    const isSchoolAppCache = key => key.startsWith('abudujana-app-') || key.startsWith('abudujana-static-');
    await Promise.all(keys.filter(key =>
      isSchoolAppCache(key) && ![CACHE_NAME, RUNTIME_CACHE].includes(key)
    ).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

function isSupabaseRequest(url) {
  return url.hostname.endsWith('.supabase.co') ||
    /\/(rest\/v1|auth\/v1|storage\/v1|functions\/v1|realtime\/v1)(\/|$)/.test(url.pathname);
}
function isCacheableStaticRequest(request, url) {
  if (request.method !== 'GET') return false;
  // Let all cross-origin requests (CDNs, Supabase, fonts, analytics, etc.)
  // pass through untouched. Only same-origin static files are cache candidates.
  if (url.origin !== self.location.origin || isSupabaseRequest(url)) return false;
  return !url.pathname.includes('/.well-known/') && !/\/api\//.test(url.pathname);
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!isCacheableStaticRequest(request, url)) return;

  // JavaScript and CSS must be refreshed from the network first. A stale
  // cached application script can leave login or cloud-sync UI in an old state
  // after GitHub Pages has already published a newer index.html.
  if (url.origin === self.location.origin && /\.(?:js|css)$/.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(RUNTIME_CACHE);
      try {
        const response = await fetchWithTimeout(request, 7000);
        if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
        return response;
      } catch (error) {
        const cached = await cache.match(request);
        if (cached) return cached;
        return new Response('', { status: 504, statusText: 'Application script unavailable offline' });
      }
    })());
    return;
  }

  // IMPORTANT: Keep HTML response bodies intact. index.html contains serialized
  // print-document HTML (including </body>) inside inline JavaScript strings.
  // Never inject scripts by regex/string replacement in the Service Worker:
  // an injected </script> can terminate the surrounding inline script early.
  if (request.mode === 'navigate') {
    // GitHub Pages hosts this app below /student-absence-system/. Treat only
    // that scope root and its index.html alias as the home/login document.
    const scopeUrl = new URL(self.registration.scope);
    const scopePath = scopeUrl.pathname.endsWith('/') ? scopeUrl.pathname : scopeUrl.pathname + '/';
    const isHomeNavigation = url.pathname === scopePath || url.pathname === scopePath + 'index.html';

    // Each navigation must read and refresh its own document cache entry.
    // The app home keeps its historical index.html cache key for fast PWA launch.
    const navigationCacheKey = isHomeNavigation
      ? './index.html'
      : new Request(new URL(url.pathname, url.origin).href, { method: 'GET' });
    const cachedPagePromise = caches.match(navigationCacheKey);

    // Return a cached copy immediately, then refresh that same page in the
    // Service Worker lifetime. Never store exam-command.html as index.html.
    event.waitUntil(cachedPagePromise.then(async cached => {
      if (!cached) return;
      try {
        const response = await fetchWithTimeout(request, 7000);
        if (response && response.ok && url.origin === self.location.origin) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(navigationCacheKey, response.clone());
        }
      } catch {
        // Keep the requested cached page available when the network is slow/offline.
      }
    }));

    event.respondWith((async () => {
      const cached = await cachedPagePromise;
      if (cached) return cached;
      try {
        const response = await fetchWithTimeout(request, 7000);
        if (response && response.ok && url.origin === self.location.origin) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(navigationCacheKey, response.clone()).catch(() => {});
        }
        return response;
      } catch (error) {
        // Falling back to index.html is valid only for the home screen.
        if (isHomeNavigation) {
          const fallback = await caches.match('./') || await caches.match('./index.html');
          if (fallback) return fallback;
        }
        return new Response(
          isHomeNavigation
            ? 'التطبيق غير متاح حالياً. افتحه مرة واحدة مع اتصال بالإنترنت.'
            : 'الصفحة المطلوبة غير متاحة حالياً. اتصل بالإنترنت وحاول مرة أخرى.',
          { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
        );
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(RUNTIME_CACHE);
    const cached = await cache.match(request);
    const networkFetch = fetchWithTimeout(request, 7000).then(response => {
      if (response && (response.ok || response.type === 'opaque')) cache.put(request, response.clone()).catch(() => {});
      return response;
    });
    if (cached) {
      event.waitUntil(networkFetch.catch(() => {}));
      return cached;
    }
    try { return await networkFetch; }
    catch (error) {
      return new Response('', { status: 504, statusText: 'Offline resource unavailable' });
    }
  })());
});


// Teacher lesson Web Push: the service worker wakes only when the browser
// delivers a push event; it does not run a background timer.
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let payload = {};
    try {
      const decoded = event.data ? event.data.json() : {};
      if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) payload = decoded;
    } catch {
      payload = { title: 'تنبيه الحصة', body: event.data ? event.data.text() : '' };
    }
    const title = String(payload.title || 'تنبيه الحصة').slice(0, 90);
    const teacherName = String(payload.teacherName || '').trim().slice(0, 120);
    const payloadTimestamp = Number(payload.timestamp);
    const options = {
      body: String(payload.body || '').slice(0, 180),
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      tag: String(payload.tag || payload.eventId || 'teacher-lesson-notification').slice(0, 120),
      renotify: false,
      data: { url: String(payload.url || './') },
      dir: 'rtl',
      lang: 'ar',
      timestamp: Number.isFinite(payloadTimestamp) && payloadTimestamp > 0 ? payloadTimestamp : Date.now()
    };
    await self.registration.showNotification(title, options);
    // A push endpoint belongs to one teacher, but several app tabs may be
    // open in the same browser profile. Only forward an in-page message when
    // the payload carries its authenticated recipient identity; the app page
    // performs a second check against its current signed-in principal.
    if (!teacherName) return;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      client.postMessage({
        type: 'TEACHER_LESSON_NOTIFICATION',
        teacherName,
        title,
        body: options.body
      });
    }
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const rawTarget = event.notification?.data?.url || './';
    let target;
    try { target = new URL(rawTarget, self.registration.scope); }
    catch { target = new URL('./', self.registration.scope); }
    // Never allow notification payloads to navigate users to an external origin.
    if (target.origin !== self.location.origin) target = new URL('./', self.registration.scope);
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      let clientOrigin = '';
      try { clientOrigin = new URL(client.url).origin; } catch { /* Ignore malformed client URLs. */ }
      if (clientOrigin === self.location.origin && typeof client.focus === 'function') {
        await client.focus();
        if (typeof client.navigate === 'function' && client.url !== target.href) {
          await client.navigate(target.href);
        }
        return;
      }
    }
    if (typeof self.clients.openWindow === 'function') await self.clients.openWindow(target.href);
  })());
});
