const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const origin = 'https://abudujana-school.github.io';
const scope = origin + '/student-absence-system/';
const source = fs.readFileSync('sw.js', 'utf8');
const examControlAssetsStart = source.indexOf('const EXAM_CONTROL_ASSETS = [');
const examControlAssetsEnd = source.indexOf('];', examControlAssetsStart);
assert.ok(examControlAssetsStart >= 0 && examControlAssetsEnd > examControlAssetsStart,
  'Service Worker must declare its Exam Control asset list');
const examControlAssets = [...source.slice(examControlAssetsStart, examControlAssetsEnd)
  .matchAll(/['"]([^'"]+)['"]/g)].map(match => match[1]);
const appShellStart = source.indexOf('const APP_SHELL = [');
const appShellEnd = source.indexOf('];', appShellStart);
assert.ok(appShellStart >= 0 && appShellEnd > appShellStart, 'Service Worker must declare its app shell');
const appShellAssets = [...source.slice(appShellStart, appShellEnd)
  .matchAll(/['"]([^'"]+)['"]/g)].map(match => match[1]);
const appShellVersionedCode = appShellAssets.filter(path => {
  const url = new URL(path, scope);
  return /\\.(?:js|css)$/i.test(url.pathname) && !!url.searchParams.get('v');
});
const trackedVersionedAssets = [...new Set([...examControlAssets, ...appShellVersionedCode])];
const cacheNameMatch = source.match(/const CACHE_NAME = ['"]([^'"]+)['"]/);
assert.ok(cacheNameMatch, 'Service Worker must declare its app-shell cache name');
const cacheName = cacheNameMatch[1];
const entries = new Map();
const registered = {};
const failingPaths = new Set();
const fetchCounts = new Map();
function requestCount(input) {
  return fetchCounts.get(toUrl(input)) || 0;
}

function toUrl(input) {
  return new URL(typeof input === 'string' ? input : input.url, scope).href;
}

function storageKey(name, input) {
  return name + '|' + toUrl(input);
}

const caches = {
  async open(name) {
    return {
      async match(input) {
        const response = entries.get(storageKey(name, input));
        return response ? response.clone() : undefined;
      },
      async put(input, response) {
        entries.set(storageKey(name, input), response.clone());
      },
      async addAll(inputs) {
        for (const input of inputs) {
          const request = input instanceof Request ? input : new Request(toUrl(input));
          const response = await mockFetch(request);
          entries.set(storageKey(name, request), response.clone());
        }
      }
    };
  },
  async match(input) {
    const suffix = '|' + toUrl(input);
    for (const [key, response] of entries) {
      if (key.endsWith(suffix)) return response.clone();
    }
    return undefined;
  },
  async keys() { return []; },
  async delete() { return true; }
};

const self = {
  location: { origin },
  registration: { scope },
  addEventListener(name, callback) { registered[name] = callback; },
  async skipWaiting() {},
  clients: { async claim() {}, async matchAll() { return []; } }
};

async function mockFetch(request) {
  const url = new URL(request.url);
  fetchCounts.set(url.href, (fetchCounts.get(url.href) || 0) + 1);
  if (failingPaths.has(url.pathname)) throw new Error('Simulated offline network');
  return new Response('network:' + url.pathname, { status: 200 });
}

vm.runInNewContext(source, {
  self,
  caches,
  fetch: mockFetch,
  Request,
  Response,
  URL,
  AbortController,
  Promise,
  setTimeout: () => 0,
  clearTimeout: () => {},
  console
}, { filename: 'sw.js' });

assert.equal(typeof registered.fetch, 'function', 'Service Worker fetch handler must be registered');

async function navigate(path) {
  const request = new Request(new URL(path, scope).href, { method: 'GET' });
  Object.defineProperty(request, 'mode', { value: 'navigate' });
  let responsePromise;
  const background = [];
  registered.fetch({
    request,
    respondWith(promise) { responsePromise = promise; },
    waitUntil(promise) { background.push(promise); }
  });
  assert.ok(responsePromise, 'Navigation request must be intercepted');
  const response = await responsePromise;
  const result = { status: response.status, body: await response.text() };
  await Promise.all(background);
  return result;
}

(async () => {
  let installPromise;
  registered.install({ waitUntil(promise) { installPromise = promise; } });
  assert.ok(installPromise, 'Service Worker install must prepare its precache assets');
  await installPromise;

  // Both the main-app versioned code and the complete Exam Control bundle
  // must be in the exact runtime cache used by the JS/CSS fetch handler.
  const runtimeCacheNameForInstall = source.match(/const RUNTIME_CACHE = ['"]([^'"]+)['"]/)[1];
  const runtimePrecache = await caches.open(runtimeCacheNameForInstall);
  for (const path of trackedVersionedAssets) {
    assert.ok(await runtimePrecache.match(path),
      'Every versioned app script/style must be ready in the runtime cache at install: ' + path);
  }

  // A later worker installation must refresh the HTML shell, but it must not
  // download any unchanged versioned application asset again.
  const firstInstallCounts = new Map(trackedVersionedAssets.map(path => [toUrl(path), requestCount(path)]));
  let secondInstallPromise;
  registered.install({ waitUntil(promise) { secondInstallPromise = promise; } });
  assert.ok(secondInstallPromise, 'A repeated Service Worker install must complete');
  await secondInstallPromise;
  for (const path of trackedVersionedAssets) {
    assert.equal(requestCount(path), firstInstallCounts.get(toUrl(path)),
      'An unchanged versioned application asset must not be downloaded again: ' + path);
  }

  const cssUrl = scope + 'exam-command.css?v=20261221-reserve-toast-layer-1';
  const dashboardCssUrl = scope + 'pearl-emerald-royale.css?v=20261220-dashboard-palette-2';
  const coreUrl = scope + './exam-command-core.js?v=20261214-science-directory-1';
  const dateUtilsUrl = scope + './exam-command-date-utils.js?v=20261212-date-utils-2';
  const rulesUrl = scope + './exam-command-rules.js?v=20261221-manager-selected-release-dates-1';
  const viewerUrl = scope + './exam-command-viewer.js?v=20261216-committee-overrides-1';
  const reportsUrl = scope + './exam-command-reports.js?v=20261218-grade12-paid-print-1';
  const officialPrintCenterUrl = scope + './exam-command-print-center.js?v=20261227-signature-official-approval-2';
  const signatureExceptionPlanUrl = scope + './exam-command-signature-exception-plan.js?v=20261227-official-approval-1';
  const pdfEngineUrl = scope + './assets/vendor/html2pdf.bundle.min.js?v=20261225-local-pdf-1';
  const localNotoFontUrls = ["./assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-500-normal.woff2?v=20261218-noto-local-1","./assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-600-normal.woff2?v=20261218-noto-local-1","./assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-700-normal.woff2?v=20261218-noto-local-1","./assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-800-normal.woff2?v=20261218-noto-local-1","./assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-500-normal.woff2?v=20261218-noto-local-1","./assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-600-normal.woff2?v=20261218-noto-local-1","./assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-700-normal.woff2?v=20261218-noto-local-1","./assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-800-normal.woff2?v=20261218-noto-local-1"].map(url => scope + url);
  const specialCommitteeUrl = scope + './exam-command-special-committee.js?v=20261227-signature-special-approval-3';
  const allocationUrl = scope + './exam-command-allocation.js?v=20261219-release-independent-fairness-1';
  const fairnessUrl = scope + './exam-command-fairness.js?v=20261212-fairness-1';
  const uiHelpersUrl = scope + './exam-command-ui-helpers.js?v=20261219-subject-release-dates-1';
  const dashboardUrl = scope + './exam-command-dashboard.js?v=20261218-render-reuse-1';
  const resultsViewUrl = scope + './exam-command-results-view.js?v=20261216-committee-overrides-1';
  const managementViewUrl = scope + './exam-command-management-view.js?v=20261219-teacher-release-groups-2';
  const dialogViewsUrl = scope + './exam-command-dialog-views.js?v=20261217-cross-day-exchange-2';
  const cloudUrl = scope + './exam-command-cloud.js?v=20261227-interactive-cache-fix-1';
  const printGatesUrl = scope + './exam-command-print-gates.js?v=20261214-unconditional-print-2';
  const distributionManagerUrl = scope + './exam-command-distribution-manager.js?v=20261227-signature-ledger-approval-1';
  const movementEngineUrl = scope + './exam-command-assignment-movement-engine.js?v=20261222-cross-duty-rotation-1';
  const interactiveEditorUrl = scope + './exam-command-interactive-editor.js?v=20261227-interactive-center-1';
  const floorMonitorManagerUrl = scope + './exam-command-floor-monitor-manager.js?v=20261224-floor-monitor-reserve-checklist-1';
  const reserveManagerUrl = scope + './exam-command-reserve-manager.js?v=20261221-reserve-independent-save-1';
  const runtimeCacheNameMatch = source.match(/const RUNTIME_CACHE = ['\"]([^'\"]+)['\"]/);
  assert.ok(runtimeCacheNameMatch, 'Service Worker must declare its runtime asset cache name');
  const runtimeCache = await caches.open(runtimeCacheNameMatch[1]);
  const precachedCss = await runtimeCache.match(cssUrl);
  const precachedDashboardCss = await runtimeCache.match(dashboardCssUrl);
  const precachedCore = await runtimeCache.match(coreUrl);
  const precachedDateUtils = await runtimeCache.match(dateUtilsUrl);
  const precachedRules = await runtimeCache.match(rulesUrl);
  const precachedViewer = await runtimeCache.match(viewerUrl);
  const precachedReports = await runtimeCache.match(reportsUrl);
  const precachedOfficialPrintCenter = await runtimeCache.match(officialPrintCenterUrl);
  const precachedSignatureExceptionPlan = await runtimeCache.match(signatureExceptionPlanUrl);
  const precachedPdfEngine = await runtimeCache.match(pdfEngineUrl);
  const precachedLocalNotoFonts = await Promise.all(localNotoFontUrls.map(url => runtimeCache.match(url)));
  precachedLocalNotoFonts.forEach((response,index) => {
    assert.ok(response && response.status === 200,
      'Local Noto Sans Arabic font must be cached during install: ' + localNotoFontUrls[index]);
  });
  const precachedSpecialCommittee = await runtimeCache.match(specialCommitteeUrl);
  const precachedAllocation = await runtimeCache.match(allocationUrl);
  const precachedFairness = await runtimeCache.match(fairnessUrl);
  const precachedUiHelpers = await runtimeCache.match(uiHelpersUrl);
  const precachedDashboard = await runtimeCache.match(dashboardUrl);
  const precachedResultsView = await runtimeCache.match(resultsViewUrl);
  const precachedManagementView = await runtimeCache.match(managementViewUrl);
  const precachedDialogViews = await runtimeCache.match(dialogViewsUrl);
  const precachedCloud = await runtimeCache.match(cloudUrl);
  const precachedPrintGates = await runtimeCache.match(printGatesUrl);
  const precachedDistributionManager = await runtimeCache.match(distributionManagerUrl);
  const precachedMovementEngine = await runtimeCache.match(movementEngineUrl);
  const precachedInteractiveEditor = await runtimeCache.match(interactiveEditorUrl);
  const precachedFloorMonitorManager = await runtimeCache.match(floorMonitorManagerUrl);
  const precachedReserveManager = await runtimeCache.match(reserveManagerUrl);
  assert.ok(precachedCss, 'Extracted Exam Control CSS must be precached for offline use');
  assert.ok(precachedDashboardCss, 'Dashboard palette stylesheet must be precached for offline use');
  assert.ok(precachedCore, 'Exam Control core utilities/config must be precached for offline use');
  assert.ok(precachedDateUtils, 'Exam Control date/time utilities must be precached for offline use');
  const expectedRulesAsset = examControlAssets.find(asset => String(asset).startsWith('./exam-command-rules.js'));
  const expectedRulesCacheKey = storageKey(runtimeCacheNameMatch[1], rulesUrl);
  assert.ok(precachedRules,
    'Exam Control teacher parsing and constraint rules must be precached for offline use. ' +
    JSON.stringify({
      runtimeCache:runtimeCacheNameMatch[1],
      rulesAsset:expectedRulesAsset,
      rulesUrl:toUrl(rulesUrl),
      expectedRulesCacheKey,
      storedRulesKey:entries.has(expectedRulesCacheKey),
      runtimeCacheKeys:[...entries.keys()].filter(key=>key.startsWith(runtimeCacheNameMatch[1]+'|')).slice(0,40),
      allRuleAssets:examControlAssets.filter(asset=>String(asset).includes('exam-command-rules.js'))
    }));
  assert.ok(precachedViewer, 'Exam Control read-only committee viewer must be precached for offline use');
  assert.ok(precachedReports, 'Exam Control print/report engine must be precached for offline use');
  assert.ok(precachedOfficialPrintCenter, 'Official exam print center must be precached for offline use');
  assert.ok(precachedSignatureExceptionPlan, 'Daily signature official exception planner must be precached for offline use');
  assert.ok(precachedPdfEngine, 'Local PDF engine must be precached for offline PDF generation');
  assert.ok(precachedAllocation, 'Exam Control allocation engine must be precached for offline use');
  assert.ok(precachedFairness, 'Exam Control fairness metrics module must be precached for offline use');
  assert.ok(precachedUiHelpers, 'Exam Control UI feedback helpers must be precached for offline use');
  assert.ok(precachedDashboard, 'Exam Control dashboard renderer must be precached for offline use');
  assert.ok(precachedResultsView, 'Exam Control results renderer must be precached for offline use');
  assert.ok(precachedManagementView, 'Exam Control management view must be precached for offline use');
  assert.ok(precachedDialogViews, 'Exam Control dialog views must be precached for offline use');
  assert.ok(precachedCloud, 'Exam Control cloud/session module must be precached for offline use');
  assert.ok(precachedPrintGates, 'Exam Control print gate calculator must be precached for offline use');
  assert.ok(precachedDistributionManager, 'Exam Control distribution manager must be precached for offline use');
  assert.ok(precachedMovementEngine, 'Assignment movement engine must be precached for offline use');
  assert.ok(precachedInteractiveEditor, 'Interactive distribution editor must be precached for offline use');
  assert.ok(precachedFloorMonitorManager, 'Independent floor-monitor manager must be precached for offline use');
  assert.ok(precachedReserveManager, 'Independent reserve-teacher manager must be precached for offline use');
  assert.ok(precachedSpecialCommittee, 'Special committee manager must be precached for offline use');
  assert.equal(await precachedCss.text(), 'network:/student-absence-system/exam-command.css');
  assert.equal(await precachedDashboardCss.text(), 'network:/student-absence-system/pearl-emerald-royale.css');
  assert.equal(await precachedCore.text(), 'network:/student-absence-system/exam-command-core.js');
  assert.equal(await precachedDateUtils.text(), 'network:/student-absence-system/exam-command-date-utils.js');
  assert.equal(await precachedRules.text(), 'network:/student-absence-system/exam-command-rules.js');
  assert.equal(await precachedViewer.text(), 'network:/student-absence-system/exam-command-viewer.js');
  assert.equal(await precachedReports.text(), 'network:/student-absence-system/exam-command-reports.js');
  assert.equal(await precachedAllocation.text(), 'network:/student-absence-system/exam-command-allocation.js');
  assert.equal(await precachedFairness.text(), 'network:/student-absence-system/exam-command-fairness.js');
  assert.equal(await precachedUiHelpers.text(), 'network:/student-absence-system/exam-command-ui-helpers.js');
  assert.equal(await precachedDashboard.text(), 'network:/student-absence-system/exam-command-dashboard.js');
  assert.equal(await precachedResultsView.text(), 'network:/student-absence-system/exam-command-results-view.js');
  assert.equal(await precachedManagementView.text(), 'network:/student-absence-system/exam-command-management-view.js');
  assert.equal(await precachedDialogViews.text(), 'network:/student-absence-system/exam-command-dialog-views.js');
  assert.equal(await precachedCloud.text(), 'network:/student-absence-system/exam-command-cloud.js');
  assert.equal(await precachedPrintGates.text(), 'network:/student-absence-system/exam-command-print-gates.js');
  assert.equal(await precachedDistributionManager.text(), 'network:/student-absence-system/exam-command-distribution-manager.js');
  assert.equal(await precachedMovementEngine.text(), 'network:/student-absence-system/exam-command-assignment-movement-engine.js');
  assert.equal(await precachedInteractiveEditor.text(), 'network:/student-absence-system/exam-command-interactive-editor.js');
  assert.equal(await precachedFloorMonitorManager.text(), 'network:/student-absence-system/exam-command-floor-monitor-manager.js');
  assert.equal(await precachedReserveManager.text(), 'network:/student-absence-system/exam-command-reserve-manager.js');
  assert.equal(await precachedSpecialCommittee.text(), 'network:/student-absence-system/exam-command-special-committee.js');

  // Cache hits for a fixed version are local; a changed version is fetched once
  // and then becomes a cache hit for subsequent requests.
  const beforeCoreCacheHit = requestCount(coreUrl);
  let cachedCorePromise;
  registered.fetch({
    request: new Request(coreUrl),
    respondWith(promise) { cachedCorePromise = promise; },
    waitUntil() {}
  });
  const cachedCoreResponse = await cachedCorePromise;
  assert.equal(cachedCoreResponse.status, 200);
  assert.equal(requestCount(coreUrl), beforeCoreCacheHit, 'A cached versioned script must not hit the network again');

  const upgradedCoreUrl = coreUrl.replace('20261214-science-directory-1', '20261225-test-version-2');
  let upgradedCorePromise;
  registered.fetch({
    request: new Request(upgradedCoreUrl),
    respondWith(promise) { upgradedCorePromise = promise; },
    waitUntil() {}
  });
  const upgradedCoreResponse = await upgradedCorePromise;
  assert.equal(upgradedCoreResponse.status, 200);
  assert.equal(requestCount(upgradedCoreUrl), 1, 'A new asset version must be fetched once');
  let upgradedCoreSecondPromise;
  registered.fetch({
    request: new Request(upgradedCoreUrl),
    respondWith(promise) { upgradedCoreSecondPromise = promise; },
    waitUntil() {}
  });
  await upgradedCoreSecondPromise;
  assert.equal(requestCount(upgradedCoreUrl), 1, 'The same new asset version must subsequently load from cache');

  failingPaths.add(new URL(cssUrl).pathname);
  failingPaths.add(new URL(dashboardCssUrl).pathname);
  failingPaths.add(new URL(coreUrl).pathname);
  failingPaths.add(new URL(dateUtilsUrl).pathname);
  failingPaths.add(new URL(rulesUrl).pathname);
  failingPaths.add(new URL(viewerUrl).pathname);
  failingPaths.add(new URL(reportsUrl).pathname);
  failingPaths.add(new URL(pdfEngineUrl).pathname);
  failingPaths.add(new URL(allocationUrl).pathname);
  failingPaths.add(new URL(fairnessUrl).pathname);
  failingPaths.add(new URL(uiHelpersUrl).pathname);
  failingPaths.add(new URL(dashboardUrl).pathname);
  failingPaths.add(new URL(resultsViewUrl).pathname);
  failingPaths.add(new URL(managementViewUrl).pathname);
  failingPaths.add(new URL(dialogViewsUrl).pathname);
  failingPaths.add(new URL(cloudUrl).pathname);
  failingPaths.add(new URL(printGatesUrl).pathname);
  failingPaths.add(new URL(distributionManagerUrl).pathname);
  failingPaths.add(new URL(interactiveEditorUrl).pathname);
  failingPaths.add(new URL(floorMonitorManagerUrl).pathname);
  failingPaths.add(new URL(reserveManagerUrl).pathname);
  let cssResponsePromise;
  registered.fetch({
    request: new Request(cssUrl),
    respondWith(promise) { cssResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineCss = await cssResponsePromise;
  assert.equal(offlineCss.status, 200, 'The extracted Exam Control stylesheet must load from cache offline');
  assert.equal(await offlineCss.text(), 'network:/student-absence-system/exam-command.css');

  let dashboardCssResponsePromise;
  registered.fetch({
    request: new Request(dashboardCssUrl),
    respondWith(promise) { dashboardCssResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineDashboardCss = await dashboardCssResponsePromise;
  assert.equal(offlineDashboardCss.status, 200, 'The dashboard palette stylesheet must load from cache offline');
  assert.equal(await offlineDashboardCss.text(), 'network:/student-absence-system/pearl-emerald-royale.css');

  let coreResponsePromise;
  registered.fetch({
    request: new Request(coreUrl),
    respondWith(promise) { coreResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineCore = await coreResponsePromise;
  assert.equal(offlineCore.status, 200, 'Exam Control core utilities/config must load from cache offline');
  assert.equal(await offlineCore.text(), 'network:/student-absence-system/exam-command-core.js');

  let dateUtilsResponsePromise;
  registered.fetch({
    request: new Request(dateUtilsUrl),
    respondWith(promise) { dateUtilsResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineDateUtils = await dateUtilsResponsePromise;
  assert.equal(offlineDateUtils.status, 200, 'Exam Control date/time utilities must load from cache offline');
  assert.equal(await offlineDateUtils.text(), 'network:/student-absence-system/exam-command-date-utils.js');

  let rulesResponsePromise;
  registered.fetch({
    request: new Request(rulesUrl),
    respondWith(promise) { rulesResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineRules = await rulesResponsePromise;
  assert.equal(offlineRules.status, 200, 'Exam Control teacher-rules module must load from cache offline');
  assert.equal(await offlineRules.text(), 'network:/student-absence-system/exam-command-rules.js');

  let viewerResponsePromise;
  registered.fetch({
    request: new Request(viewerUrl),
    respondWith(promise) { viewerResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineViewer = await viewerResponsePromise;
  assert.equal(offlineViewer.status, 200, 'Exam Control committee viewer must load from cache offline');
  assert.equal(await offlineViewer.text(), 'network:/student-absence-system/exam-command-viewer.js');

  let reportsResponsePromise;
  registered.fetch({
    request: new Request(reportsUrl),
    respondWith(promise) { reportsResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineReports = await reportsResponsePromise;
  assert.equal(offlineReports.status, 200, 'Exam Control print/report engine must load from cache offline');
  assert.equal(await offlineReports.text(), 'network:/student-absence-system/exam-command-reports.js');

  let officialPrintCenterResponsePromise;
  registered.fetch({
    request: new Request(officialPrintCenterUrl),
    respondWith(promise) { officialPrintCenterResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineOfficialPrintCenter = await officialPrintCenterResponsePromise;
  assert.equal(offlineOfficialPrintCenter.status, 200, 'Official exam print center must load from cache offline');
  assert.equal(await offlineOfficialPrintCenter.text(), 'network:/student-absence-system/exam-command-print-center.js');

  let pdfEngineResponsePromise;
  registered.fetch({
    request: new Request(pdfEngineUrl),
    respondWith(promise) { pdfEngineResponsePromise = promise; },
    waitUntil() {}
  });
  const offlinePdfEngine = await pdfEngineResponsePromise;
  assert.equal(offlinePdfEngine.status, 200, 'Local PDF engine must load from cache offline');
  assert.equal(await offlinePdfEngine.text(), 'network:/student-absence-system/assets/vendor/html2pdf.bundle.min.js');

  let allocationResponsePromise;
  registered.fetch({
    request: new Request(allocationUrl),
    respondWith(promise) { allocationResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineAllocation = await allocationResponsePromise;
  assert.equal(offlineAllocation.status, 200, 'Exam Control allocation engine must load from cache offline');
  assert.equal(await offlineAllocation.text(), 'network:/student-absence-system/exam-command-allocation.js');

  let fairnessResponsePromise;
  registered.fetch({
    request: new Request(fairnessUrl),
    respondWith(promise) { fairnessResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineFairness = await fairnessResponsePromise;
  assert.equal(offlineFairness.status, 200, 'Exam Control fairness metrics module must load from cache offline');
  assert.equal(await offlineFairness.text(), 'network:/student-absence-system/exam-command-fairness.js');

  let uiHelpersResponsePromise;
  registered.fetch({
    request: new Request(uiHelpersUrl),
    respondWith(promise) { uiHelpersResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineUiHelpers = await uiHelpersResponsePromise;
  assert.equal(offlineUiHelpers.status, 200, 'Exam Control UI feedback helpers must load from cache offline');
  assert.equal(await offlineUiHelpers.text(), 'network:/student-absence-system/exam-command-ui-helpers.js');

  let dashboardResponsePromise;
  registered.fetch({
    request: new Request(dashboardUrl),
    respondWith(promise) { dashboardResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineDashboard = await dashboardResponsePromise;
  assert.equal(offlineDashboard.status, 200, 'Exam Control dashboard renderer must load from cache offline');
  assert.equal(await offlineDashboard.text(), 'network:/student-absence-system/exam-command-dashboard.js');

  let resultsViewResponsePromise;
  registered.fetch({
    request: new Request(resultsViewUrl),
    respondWith(promise) { resultsViewResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineResultsView = await resultsViewResponsePromise;
  assert.equal(offlineResultsView.status, 200, 'Exam Control results renderer must load from cache offline');
  assert.equal(await offlineResultsView.text(), 'network:/student-absence-system/exam-command-results-view.js');

  let managementViewResponsePromise;
  registered.fetch({
    request: new Request(managementViewUrl),
    respondWith(promise) { managementViewResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineManagementView = await managementViewResponsePromise;
  assert.equal(offlineManagementView.status, 200, 'Exam Control management view must load from cache offline');
  assert.equal(await offlineManagementView.text(), 'network:/student-absence-system/exam-command-management-view.js');

  let cloudResponsePromise;
  registered.fetch({
    request: new Request(cloudUrl),
    respondWith(promise) { cloudResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineCloud = await cloudResponsePromise;
  assert.equal(offlineCloud.status, 200, 'Exam Control cloud/session module must load from cache offline');
  assert.equal(await offlineCloud.text(), 'network:/student-absence-system/exam-command-cloud.js');

  let printGatesResponsePromise;
  registered.fetch({
    request: new Request(printGatesUrl),
    respondWith(promise) { printGatesResponsePromise = promise; },
    waitUntil() {}
  });
  const offlinePrintGates = await printGatesResponsePromise;
  assert.equal(offlinePrintGates.status, 200, 'Exam Control print gate calculator must load from cache offline');
  assert.equal(await offlinePrintGates.text(), 'network:/student-absence-system/exam-command-print-gates.js');

  let distributionManagerResponsePromise;
  registered.fetch({
    request: new Request(distributionManagerUrl),
    respondWith(promise) { distributionManagerResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineDistributionManager = await distributionManagerResponsePromise;
  assert.equal(offlineDistributionManager.status, 200, 'Exam Control distribution manager must load from cache offline');
  assert.equal(await offlineDistributionManager.text(), 'network:/student-absence-system/exam-command-distribution-manager.js');

  let floorMonitorManagerResponsePromise;
  registered.fetch({
    request: new Request(floorMonitorManagerUrl),
    respondWith(promise) { floorMonitorManagerResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineFloorMonitorManager = await floorMonitorManagerResponsePromise;
  assert.equal(offlineFloorMonitorManager.status, 200, 'Independent floor-monitor manager must load from cache offline');
  assert.equal(await offlineFloorMonitorManager.text(), 'network:/student-absence-system/exam-command-floor-monitor-manager.js');

  let reserveManagerResponsePromise;
  registered.fetch({
    request: new Request(reserveManagerUrl),
    respondWith(promise) { reserveManagerResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineReserveManager = await reserveManagerResponsePromise;
  assert.equal(offlineReserveManager.status, 200, 'Independent reserve-teacher manager must load from cache offline');
  assert.equal(await offlineReserveManager.text(), 'network:/student-absence-system/exam-command-reserve-manager.js');

  let dialogViewsResponsePromise;
  registered.fetch({
    request: new Request(dialogViewsUrl),
    respondWith(promise) { dialogViewsResponsePromise = promise; },
    waitUntil() {}
  });
  const offlineDialogViews = await dialogViewsResponsePromise;
  assert.equal(offlineDialogViews.status, 200, 'Exam Control dialog views must load from cache offline');
  assert.equal(await offlineDialogViews.text(), 'network:/student-absence-system/exam-command-dialog-views.js');

  const homeUrl = scope + 'index.html';
  const examUrl = scope + 'exam-command.html';
  const missingUrl = scope + 'offline-page.html';
  entries.set(storageKey(cacheName, homeUrl), new Response('cached-home'));
  entries.set(storageKey(cacheName, examUrl), new Response('cached-exam'));

  const exam = await navigate('exam-command.html');
  assert.equal(exam.status, 200);
  assert.equal(exam.body, 'cached-exam', 'Exam navigation must return the exam page, not index.html');

  const cache = await caches.open(cacheName);
  const examAfterRevalidation = await cache.match(examUrl);
  assert.ok(examAfterRevalidation, 'Exam page must remain cached under its own URL');
  assert.equal(await examAfterRevalidation.text(), 'network:/student-absence-system/exam-command.html');
  const homeAfterExamNavigation = await cache.match(homeUrl);
  assert.equal(await homeAfterExamNavigation.text(), 'cached-home', 'Exam revalidation must not overwrite the home page cache');

  const home = await navigate('./');
  assert.equal(home.status, 200);
  assert.equal(home.body, 'cached-home', 'The app root must continue to open the cached login page');
  const homeAfterRevalidation = await cache.match(homeUrl);
  assert.equal(await homeAfterRevalidation.text(), 'network:/student-absence-system/');

  failingPaths.add(new URL(missingUrl).pathname);
  const missing = await navigate('offline-page.html');
  assert.equal(missing.status, 503, 'An uncached offline page must fail clearly');
  assert.notEqual(missing.body, 'cached-home', 'A missing page must never be replaced with the home page');

  console.log('Service Worker navigation regression tests passed.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
