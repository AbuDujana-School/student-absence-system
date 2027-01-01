// 2026-12-28: allow General Admin to approve daily signature edits from viewer-route print preview.
// 2026-12-23: refresh the exam command shell for reserve specialty labels and period-based floor monitors.
// 2026-12-15: remove the two legacy general reports; retain the five independent official print outputs.
// 2026-12-29: persist daily signature approval failure stages in the isolated draft; clarify approval confirmation.
// 2026-12-29: defer unseen dashboard activity monitor reads without caching results.
// 2027-01-01: force installed PWAs onto the offline PIN reauthentication release.
// 2027-01-01: preserve the login header while the software keyboard resizes the viewport.
// 2027-01-01: freeze the login flex margin while mobile keyboards resize the viewport.
const CACHE_NAME = 'abudujana-app-v441';
const APP_SHELL = [
  './',
  './index.html',

  './manifest.webmanifest',
  './logo.png',
  './sw.js',
  './teacher-lesson-notifications.js?v=20261202-8',
  './teacher-attendance-compliance-data.js?v=20261129-server-attendance-1',
  './teacher-attendance-compliance.js?v=20261230-demand-owner-1',
  './admin-comprehensive-absence-report-data.js?v=20261229-protected-range-1',
  './exam-control-integration.js?v=20261231-exam-perf-1',
  './exam-command.html',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png'
];
const STARTUP_ASSETS = [
  './pearl-emerald-royale.css?v=20261220-dashboard-palette-2',
  './assets/Code_Generated_Image.webp?v=20270101-login-original-background-2',
  './icons/icon-192.png',
  './logo.png'
];
// Standalone Exam Control assets must be available offline, including rules, views, cloud session management and synchronization.
const EXAM_CONTROL_ASSETS = [
  './exam-command-sections.css?v=20261231-four-2',
  './exam-command-sections.js?v=20261231-four-1',
  './exam-command.css?v=20261228-admin-duty-exceptions-2',
  './exam-command-core.js?v=20261214-science-directory-1',
  './exam-command-date-utils.js?v=20261212-date-utils-2',
  './exam-command-rules.js?v=20261229-general-admin-exception-2',
  './exam-command-viewer.js?v=20261216-committee-overrides-1',
  './exam-command-reports.js?v=20261218-grade12-paid-print-1',
  './assets/vendor/html2pdf.bundle.min.js?v=20261225-local-pdf-1',
  './exam-command-print-center.js?v=20261231-signature-focus-1',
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
  './exam-command-cloud.js?v=20261231-exam-perf-1',
  './exam-command-print-gates.js?v=20261214-unconditional-print-2',
  './exam-command-signature-exception-plan.js?v=20261229-general-admin-exception-2',
  './exam-command-distribution-manager.js?v=20261231-exam-perf-1',
  './exam-command-assignment-movement-engine.js?v=20261222-cross-duty-rotation-1',
  './exam-command-interactive-editor.js?v=20261231-exam-perf-1',
  './exam-interactive-center.js?v=20261227-center-1',
  './exam-interactive-center.css?v=20261227-center-1',
  './exam-command-floor-monitor-manager.js?v=20261224-floor-monitor-reserve-checklist-1',
  './exam-command-reserve-manager.js?v=20261231-exam-perf-1',
  './exam-command-special-committee.js?v=20261229-general-admin-exception-1'
];
const RUNTIME_CACHE = 'abudujana-static-v265';

// Keep versioned assets durable across Service Worker releases. Cache.addAll()
// fetches every URL again even when it is already stored, so only add missing
// immutable/versioned assets. A changed asset must use a new ?v= value.
function isVersionedCodeAsset(path) {
  if (!/\.(?:js|css)(?:\?|$)/i.test(String(path))) return false;
  return !!new URL(path, self.registration.scope).searchParams.get('v');
}

async function cacheMissingAssets(cache, assetPaths) {
  const missing = [];
  for (const path of assetPaths) {
    const request = path instanceof Request
      ? path
      : new Request(new URL(path, self.registration.scope));
    if (!await cache.match(request)) missing.push(request);
  }
  if (missing.length) await cache.addAll(missing);
}

/**
 * Remove only the superseded login backgrounds after the replacement artwork
 * has been successfully precached. Query variants are covered by pathname.
 */
async function removeObsoleteLoginArtwork(cache) {
  const obsoletePathnames = new Set([
    new URL('./assets/1796025364571.jpeg', self.registration.scope).pathname,
    new URL('./assets/login-bg-omani.webp', self.registration.scope).pathname
  ]);
  const requests = await cache.keys();
  await Promise.all(requests.filter(request => {
    const url = new URL(request.url);
    return url.origin === self.location.origin && obsoletePathnames.has(url.pathname);
  }).map(request => cache.delete(request)));
}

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
        // Refresh HTML and stable-name shell files on each release so index,
        // manifest, icons, logo and Service Worker itself cannot remain stale.
        // Versioned JS/CSS are immutable by URL and are downloaded only on a cache miss.
        const documentPaths = new Set(['./', './index.html', './exam-command.html']);
        const versionedCode = APP_SHELL.filter(isVersionedCodeAsset);
        const refreshPaths = APP_SHELL.filter(path => !versionedCode.includes(path));
        const refreshRequests = refreshPaths.map(path => documentPaths.has(path)
          ? new Request(new URL(path, self.registration.scope), { cache: 'reload' })
          : path);
        await cache.addAll(refreshRequests);
        // Versioned code is served from the runtime cache in the fetch handler;
        // store it there (not in CACHE_NAME) so the first installed launch is
        // also an actual cache hit and works offline immediately.
        const runtimeCache = await caches.open(RUNTIME_CACHE);
        await cacheMissingAssets(runtimeCache, versionedCode);
        // External CDN and backend requests are deliberately not precached.
        // They remain normal browser network requests and are never intercepted here.
      })();
      const startupAssetPrecache = (async () => {
        // Refresh the stable-name logo and keep hashed/versioned artwork cached.
        // Change the artwork URL when replacing it so a new file is fetched once.
        const cache = await caches.open(RUNTIME_CACHE);
        await cache.addAll(['./logo.png']);
        await cacheMissingAssets(cache, STARTUP_ASSETS.filter(path => path !== './logo.png'));
        await removeObsoleteLoginArtwork(cache);
      })();
      const examControlAssetPrecache = (async () => {
        // Preserve the complete standalone Exam Control offline bundle while
        // downloading only assets whose versioned URL is not already cached.
        const cache = await caches.open(RUNTIME_CACHE);
        await cacheMissingAssets(cache, EXAM_CONTROL_ASSETS);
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

  // Versioned JavaScript and CSS use their ?v= URL as the cache identity.
  // Every changed local script/style must bump that value; unchanged assets are
  // served from cache and a new URL is fetched once. Unversioned files remain
  // network-first below as a safe compatibility fallback.
  if (url.origin === self.location.origin && /\.(?:js|css)$/.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(RUNTIME_CACHE);
      const cached = await cache.match(request);
      const hasImmutableVersion = !!url.searchParams.get('v');

      // A versioned URL is the cache identity: when its v= value changes, the
      // cache misses and fetches the new release; while unchanged, startup is
      // served locally without another network transfer.
      if (hasImmutableVersion && cached) return cached;

      try {
        const response = await fetchWithTimeout(request, 7000);
        if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
        return response;
      } catch (error) {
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
