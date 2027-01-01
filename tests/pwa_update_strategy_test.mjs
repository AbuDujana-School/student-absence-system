import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const examHtml = readFileSync(new URL('../exam-command.html', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
const logo = readFileSync(new URL('../logo.png', import.meta.url));

test('installed PWA checks for a fresh service worker immediately on startup', () => {
  const appBuildVersion = html.match(/<meta name="app-build" content="([^"]+)"/)?.[1];
  assert.ok(appBuildVersion, "index.html must declare an app build marker");
  const workerRegistration = html.match(/workerContainer\.register\("([^"]+)",\s*\{\s*updateViaCache:\s*"none"\s*\}\)/);
  assert.ok(workerRegistration, "service worker must register without browser cache");
  const appBuildVersionForWorker = appBuildVersion.replace(/^(\d{4})-(\d{2})-(\d{2})-/, "$1$2$3-");
  assert.equal(new URL(workerRegistration[1], "https://school.example/").searchParams.get("v"), appBuildVersionForWorker);
  assert.match(html, /registration\.update\(\)/);
  assert.doesNotMatch(html, /window\.addEventListener\("load",\s*\(\)\s*=>\s*\{\s*navigator\.serviceWorker\.register/);
});

test('service worker rotates the app shell while preserving the runtime asset cache', () => {
  const appBuildVersion = html.match(/<meta name="app-build" content="([^"]+)"/)?.[1];
  assert.match(sw, /const CACHE_NAME = 'abudujana-app-v\d+';/);
  assert.match(sw, /const RUNTIME_CACHE = 'abudujana-static-v\d+';/);
  assert.ok(sw.includes("const STARTUP_ASSETS = ["));
  assert.ok(sw.includes("'./assets/login-bg-omani.webp?v=20270101-login-oman-heritage-1'"));
  assert.ok(sw.includes("function isVersionedCodeAsset(path)"));
  assert.ok(sw.includes("async function cacheMissingAssets(cache, assetPaths)"));
  assert.ok(sw.includes("await cache.addAll(['./logo.png'])"));
  assert.ok(sw.includes("await cacheMissingAssets(cache, STARTUP_ASSETS.filter(path => path !== './logo.png'))"));
  assert.ok(sw.includes("await cacheMissingAssets(cache, EXAM_CONTROL_ASSETS)"));
  assert.ok(sw.includes("const versionedCode = APP_SHELL.filter(isVersionedCodeAsset)"));
  assert.ok(sw.includes("const refreshPaths = APP_SHELL.filter(path => !versionedCode.includes(path))"));
  assert.ok(sw.includes("await cache.addAll(refreshRequests)"));
  assert.ok(sw.includes("await cacheMissingAssets(runtimeCache, versionedCode)"),
    "Main-app scripts must be precached in the same runtime cache used by the fetch handler");
  assert.doesNotMatch(sw, /cacheMissingAssets\\(cache,\\s*versionedCode\\)/,
    "Main-app scripts must not be precached into the unused app-shell cache");
  assert.ok(sw.includes("new Request(new URL(path, self.registration.scope), { cache: 'reload' })"));
  assert.ok(sw.includes("./exam-control-integration.js?v=20261231-exam-perf-1"));
  assert.ok(sw.includes("./exam-command-cloud.js?v=20261231-exam-perf-1"));
  assert.ok(examHtml.includes("./exam-command-cloud.js?v=20261231-exam-perf-1"));
  assert.ok(examHtml.includes("./exam-command-print-center.js?v=20261231-signature-focus-1"));
  assert.ok(sw.includes("./exam-command-print-center.js?v=20261231-signature-focus-1"));
  assert.ok(examHtml.includes("./exam-command-rules.js?v=20261229-general-admin-exception-2"));
  assert.ok(sw.includes("./exam-command-rules.js?v=20261229-general-admin-exception-2"));
  assert.ok(examHtml.includes("./exam-command-signature-exception-plan.js?v=20261229-general-admin-exception-2"));
  assert.ok(sw.includes("./exam-command-signature-exception-plan.js?v=20261229-general-admin-exception-2"));
  assert.ok(examHtml.includes("./exam-command-special-committee.js?v=20261229-general-admin-exception-1"));
  assert.ok(sw.includes("./exam-command-special-committee.js?v=20261229-general-admin-exception-1"));
  assert.equal(sw.includes("./exam-command-cloud.js?v=20261225-five-minute-access-poll-1"), false);
  assert.ok(sw.includes("const CACHE_NAME = 'abudujana-app-v437';"));
  assert.ok(sw.includes("const RUNTIME_CACHE = 'abudujana-static-v265';"));
  assert.equal(sw.includes("./exam-control-integration.js?v=20261215-home-exam-card-only-1"), false);
  assert.equal(sw.includes("./exam-command-cloud.js?v=20261222-cross-duty-rotation-1"), false);
  assert.doesNotMatch(sw, /cache\.addAll\(EXAM_CONTROL_ASSETS\)/,
    "unchanged Exam Control assets must not be downloaded again during every worker installation");
  assert.doesNotMatch(sw, /const CACHE_NAME = 'abudujana-app-v107';/, 'A new release must not reuse the retired app-shell cache');
  assert.doesNotMatch(sw, /const RUNTIME_CACHE = 'abudujana-static-v100';/, 'A new release must not reuse the retired runtime cache');
  assert.equal(appBuildVersion, '2027-01-01-login-oman-heritage-1');
  assert.ok(html.includes('<link rel="preload" as="image" href="./assets/login-bg-omani.webp?v=20270101-login-oman-heritage-1" fetchpriority="high">'));
  assert.ok(html.includes('<link rel="preload" as="image" href="./logo.png" fetchpriority="high">'));
  assert.ok(sw.includes('./teacher-attendance-compliance-data.js?v=20261129-server-attendance-1'));
  assert.ok(sw.includes('./teacher-attendance-compliance.js?v=20261230-demand-owner-1'));
  assert.ok(sw.includes('./admin-comprehensive-absence-report-data.js?v=20261229-protected-range-1'));
  assert.match(sw, /fetch\(request,\s*\{\s*cache:\s*'no-store'/);
});

test('installed PWA serves the requested cached page immediately and revalidates that page in the background', () => {
  const start = sw.indexOf("  if (request.mode === 'navigate') {");
  const end = sw.indexOf("\n\n  event.respondWith((async () => {", start);
  assert.ok(start >= 0 && end > start, "navigation handler must exist");
  const navigation = sw.slice(start, end);
  const responsePath = navigation.slice(navigation.indexOf("event.respondWith("));

  assert.ok(navigation.includes("const isHomeNavigation = url.pathname === scopePath || url.pathname === scopePath + 'index.html';"));
  assert.ok(navigation.includes("const navigationCacheKey = isHomeNavigation"));
  assert.ok(navigation.includes("? './index.html'"));
  assert.ok(navigation.includes(": new Request(new URL(url.pathname, url.origin).href, { method: 'GET' });"));
  assert.ok(navigation.includes("const cachedPagePromise = caches.match(navigationCacheKey);"));
  assert.match(navigation, /event\.waitUntil\(cachedPagePromise\.then\(async cached => \{/);
  assert.match(responsePath, /const cached = await cachedPagePromise;\s*if \(cached\) return cached;/);
  assert.ok(
    responsePath.indexOf("if (cached) return cached;") < responsePath.indexOf("fetchWithTimeout(request, 7000)"),
    "a cached page must be returned before its network fallback"
  );
  assert.ok(navigation.includes("await cache.put(navigationCacheKey, response.clone())"));
  assert.ok(navigation.includes("if (isHomeNavigation)"));
  assert.ok(!navigation.includes("cache.put('./index.html'"), "non-home pages must never overwrite the login page cache");
});
test('teacher daily substitution notice checks immediately and then at a lower idle polling rate', () => {
  assert.match(html, /await bounded\(teacherShowDailySubstitutionWelcome\(\), 7000/);
  const watcherStart = html.indexOf('function teacherStartDailySubstitutionWatcher()');
  const watcherEnd = html.indexOf('async function openTeacherTimetableView()', watcherStart);
  assert.ok(watcherStart >= 0 && watcherEnd > watcherStart);
  const watcher = html.slice(watcherStart, watcherEnd);
  assert.match(watcher, /teacherShowDailySubstitutionWelcome\(\)/);
  assert.match(watcher, /\}, 300000\);/);
  assert.doesNotMatch(watcher, /\}, 120000\);/);
});

test('silent cloud manifest heartbeat is reduced to five minutes while reconnect checks remain immediate', () => {
  const heartbeatStart = html.indexOf('// The manifest-only heartbeat runs every five minutes.');
  assert.ok(heartbeatStart >= 0);
  const heartbeat = html.slice(heartbeatStart, heartbeatStart + 360);
  assert.match(heartbeat, /resumeCloudSync\(\)[\s\S]*?\}, 300000\);/);
  assert.doesNotMatch(heartbeat, /\}, 120000\);/);
  assert.match(html, /window\.addEventListener\('online',[\s\S]*?resumeCloudSync\(\)/);
  assert.match(html, /window\.addEventListener\('pageshow', resumeCloudSync\)/);
  assert.match(html, /document\.addEventListener\('visibilitychange',[\s\S]*?resumeCloudSync\(\)/);
});

test('teacher substitution polling is deduplicated across heartbeat sources and resets each Oman day', () => {
  assert.ok(html.includes('let teacherReserveNoticeLastCheckedAt = 0;'));
  assert.ok(html.includes('let teacherReserveNoticeLastCheckedDate = "";'));
  assert.ok(html.includes('let teacherReserveNoticeLastCheckedUser = "";'));
  const start = html.indexOf('async function teacherShowDailySubstitutionWelcome()');
  const end = html.indexOf('function teacherStartDailySubstitutionWatcher()', start);
  assert.ok(start >= 0 && end > start);
  const check = html.slice(start, end);
  assert.match(check, /teacherReserveNoticeLastCheckedDate !== omanDate/);
  assert.match(check, /teacherReserveNoticeLastCheckedUser !== teacherName/);
  assert.match(check, /teacherReserveNoticeLastCheckedUser = teacherName/);
  assert.match(check, /Date\.now\(\) - teacherReserveNoticeLastCheckedAt < 300000/);
  assert.match(check, /teacherReserveNoticeLastCheckedAt = Date\.now\(\)/);
  assert.ok(check.indexOf('!navigator.onLine') >= 0 &&
    check.indexOf('!navigator.onLine') < check.indexOf('teacherReserveNoticeLastCheckedAt = Date.now()'),
    'Offline or reconnecting teachers must not consume the cooldown before a valid session check');
  assert.ok(check.indexOf('if (!token) return;') < check.indexOf('teacherReserveNoticeLastCheckedAt = Date.now()'),
    'The cooldown starts only after a session token is available');
});

test('teacher timetable auto-refresh runs only every 40 minutes and loads immediately when opened', () => {
  const start = html.indexOf('async function openTeacherTimetableView()');
  const end = html.indexOf('function closeTeacherTimetableView()', start);
  assert.ok(start >= 0 && end > start);
  const watcher = html.slice(start, end);
  assert.match(watcher, /await teacherTimetableLoad\(true\)/,
    'Opening the timetable must still fetch current data immediately');
  assert.match(watcher, /teacherTimetableLastFetchAt >= 2400000/,
    'The unattended timetable refresh threshold must be 40 minutes');
  assert.doesNotMatch(watcher, /teacherTimetableLastFetchAt >= (?:300000|60000)/,
    'The timetable view must not issue frequent background data refreshes');
  const visibilityStart = html.indexOf("document.addEventListener('visibilitychange'", html.indexOf('let cloudResumeInProgress'));
  const visibilityEnd = html.indexOf("  // The manifest-only heartbeat", visibilityStart);
  const visibility = html.slice(visibilityStart, visibilityEnd);
  assert.match(visibility, /teacherTimetableLastFetchAt >= 2400000/,
    'Returning to the app must refresh the timetable only when its data is older than 40 minutes');
  assert.doesNotMatch(html, /teacherTimetableRefreshBtn/,
    'No manual refresh button should be added to the teacher timetable');
  const refresh = html.indexOf('async function teacherTimetableLoad(showLoading = false)');
  assert.ok(refresh >= 0, 'The normal timetable loading function must remain available');
  const loadEnd = html.indexOf('const TEACHER_RESERVE_WELCOME_KEY', refresh);
  const load = html.slice(refresh, loadEnd);
  assert.match(load, /teacherTimetableLoadBusy = false/);
  assert.doesNotMatch(load, /refreshButton/,
    'The data loader must not depend on a manual refresh button');
});

test('installed pages refresh after a new worker controls the login page', () => {
  assert.match(html, /hadControllerAtStartup = Boolean\(navigator\.serviceWorker\.controller\)/);
  assert.match(html, /navigator\.serviceWorker\.addEventListener\("controllerchange"/);
  assert.ok(html.includes("if (loginIsVisible)"));
  assert.ok(html.includes("window.location.reload()"));
  assert.match(html, /pwaUpdateNotice/);
  assert.match(html, /تحديث الآن/);
});

test('reserve scope and supporting departments use clear glass selection controls', () => {
  const reserve = readFileSync(new URL('../reserve-workflow.js', import.meta.url), 'utf8');
  assert.ok(reserve.includes('data-reserve-scope="local"'));
  assert.ok(reserve.includes('data-reserve-scope="external"'));
  assert.ok(reserve.includes('.subx-department-choice-card[data-reserve-scope=local].is-active{background:linear-gradient'));
  assert.ok(reserve.includes('data-canonical-department-id'));
  assert.ok(reserve.includes('subx-canonical-department-card input{position:static;display:block;width:27px;height:27px'));
  assert.ok(reserve.includes('data-department-bulk="all"'));
  assert.ok(reserve.includes('data-teacher-group-action="all"'));
  assert.ok(reserve.includes('expanded.hidden=!ids.includes(id)'));
  assert.ok(reserve.includes('subx-canonical-teacher-checkbox{width:27px!important;height:27px!important'));
});

// The message layout is exercised in detail by reserve_archive_refresh_test.ts.
test('reserve WhatsApp distribution uses the shared Arabic school report template', () => {
  const reserve = readFileSync(new URL('../reserve-workflow.js', import.meta.url), 'utf8');
  const shareStart = reserve.indexOf('window.timetableDailyShareWhatsApp = async function ()');
  const shareEnd = reserve.indexOf('function applyTeacherTimetablePresentation', shareStart);
  const share = reserve.slice(shareStart, shareEnd);
  const formatterStart = reserve.indexOf('function buildReserveWhatsAppMessage(');
  const formatterEnd = reserve.indexOf('function applyTeacherTimetablePresentation', formatterStart);
  const formatter = reserve.slice(formatterStart, formatterEnd);
  assert.ok(shareStart >= 0 && shareEnd > shareStart);
  assert.ok(share.includes('const subject=await reservePrintActorSubject();'));
  assert.ok(share.includes('const message=buildReserveWhatsAppMessage(groups,date,weekday,subject);'));
  assert.ok(formatter.includes('مدرسة أبو دجانة الأنصاري'));
  assert.ok(formatter.includes('📚 *المادة:*'));
  assert.ok(formatter.includes('🗓️ *التاريخ:*'));
  assert.ok(formatter.includes('. المعلم الغائب:*'));
  assert.ok(formatter.includes('*الاحتياط:*'));
  assert.ok(formatter.includes('━━━━━━━━━━━━━━━━━━'));
  assert.ok(formatter.includes('شكرًا لتعاونكم وحرصكم الدائم'));
});

test('supporting department teacher cards recover when the source renderer populates asynchronously', () => {
  const reserve = readFileSync(new URL('../reserve-workflow.js', import.meta.url), 'utf8');
  assert.ok(reserve.includes('canonicalTeacherSourceHost.dataset.canonicalTeacherObserverBound'));
  assert.ok(reserve.includes('canonicalTeacherObserver.observe(canonicalTeacherSourceHost,{childList:true,subtree:true})'));
  assert.ok(reserve.includes('enhanceCanonicalTeacherCards();'));
  assert.match(reserve, /if\(typeof window\.renderSubstitutionOtherTeacherChoices==="function"\)\s*\{\s*window\.renderSubstitutionOtherTeacherChoices\(\);\s*\}/);
});


test('app entry is a direct traditional PIN gate without splash or custom keypad', () => {
 const start=html.indexOf('<div id="loginView"'),end=html.indexOf('<section id="uiReviewLauncher"',start);
 assert.ok(start>=0&&end>start);const login=html.slice(start,end);
 assert.doesNotMatch(html,/id="schoolSplash"|dismissSchoolSplash|function closeSplash/);
 assert.match(login,/id="schoolLoginPinInput"[^>]*type="password"[^>]*inputmode="numeric"/);
 assert.match(login,/id="loginSubmitBtn"/);
 assert.equal(login.includes("schoolLoginPad"),false);
 assert.equal(login.includes("data-digit="),false);
 assert.match(html,/SCHOOL_LOGIN_PIN_MIN_LENGTH=4/);
 assert.match(html,/SCHOOL_LOGIN_PIN_MAX_LENGTH=20/);
 assert.match(html,/function initSchoolLoginPad\(\)/);
 assert.ok(html.includes('document.body.classList.add("login-mode")'));
 assert.equal(manifest.start_url,"./index.html");
 assert.match(sw,/'\.\/logo\.png'/);
 assert.deepEqual([...logo.subarray(0,8)],[137,80,78,71,13,10,26,10],"school logo must be a valid PNG file");
});

test('traditional PIN gate uses one native numeric password field and preserves app authentication', () => {
  const loginStart = html.indexOf('<div id="loginView"');
  const loginEnd = html.indexOf('<section id="uiReviewLauncher"', loginStart);
  const login = html.slice(loginStart, loginEnd);
  assert.ok(login.includes('مدرسة أبو دجانة الأنصاري للبنين'));
  assert.ok(login.includes('العلمُ بَناءٌ، والأخلاقُ أساسُه'));
  assert.ok(login.includes('for="schoolLoginPinInput"'));
  assert.match(login, /type="password"/);
  assert.match(login, /inputmode="numeric"/);
  assert.match(login, /pattern="\[0-9\]\*"/);
  assert.ok(login.includes('id="loginSubmitBtn"'));
  assert.ok(!login.includes("schoolLoginPad"));
  assert.ok(!login.includes("data-digit="));
  assert.ok(html.includes("min-height:100dvh"));
  assert.ok(html.includes("traditional-native-pin-login"));
  const loginHandler = html.slice(html.indexOf("async function handleUserLogin(e)"), html.indexOf("async function findUserByPinWithRecord"));
  assert.ok(loginHandler.includes('action: "app_login", pin'));
  assert.equal(loginHandler.includes("schoolLoginPinCode.trim()"), true);
  assert.equal(manifest.background_color, '#04121f');
  assert.equal(manifest.theme_color, '#04121f');
});

test('Omani heritage PIN gate uses a protected non-submitting form and versioned PWA shell', () => {
  const head=html.slice(0,html.indexOf('</head>'));
  assert.equal((head.match(/<style/g)||[]).length,head.split('</style>').length-1,'all head style tags must close before </head>');
  const bodyStart=html.indexOf('<body');
  const loginStart=html.indexOf('<div id="loginView"');
  assert.ok(bodyStart>0&&loginStart>bodyStart);
  assert.ok(loginStart<html.indexOf('</main>',loginStart));
  const login=html.slice(loginStart,html.indexOf('<section id="uiReviewLauncher"',loginStart));
  assert.match(login, /<form id="schoolLoginForm"[^>]*action="javascript:void\\(0\\)" novalidate autocomplete="off"/);
  assert.match(login, /<input id="schoolLoginPinInput"[^>]*type="password"[^>]*inputmode="numeric"/);
  assert.match(login, /<button type="button" class="login-submit-btn" id="loginSubmitBtn">/);
  assert.equal(login.includes("schoolLoginPad"),false);
  assert.equal(login.includes("data-digit="),false);
  assert.ok(html.includes("oman-heritage-login-v1"));
  assert.ok(html.includes("min-height:100dvh"));
  assert.ok(!head.includes('<script src='));
  assert.equal(manifest.orientation,'any');
});

test('Omani heritage login keeps all controls in natural flex flow on short viewports', () => {
  const styleStart = html.indexOf('<style id="oman-heritage-login-v1">');
  const styleEnd = html.indexOf('</style>', styleStart);
  assert.ok(styleStart >= 0 && styleEnd > styleStart);
  const style = html.slice(styleStart, styleEnd);
  assert.ok(style.includes('.login-content{position:relative!important'));
  assert.ok(style.includes('display:flex!important;flex:1 0 auto!important;flex-direction:column!important'));
  assert.ok(style.includes('.login-form{position:relative!important'));
  assert.ok(style.includes('max-height:680px'));
  assert.ok(style.includes('max-width:360px'));
  assert.ok(style.includes('height:54px!important'));
  assert.ok(style.includes('min-height:100dvh!important'));
  assert.ok(!style.includes('.login-form{position:absolute'));
});

test('PIN and supporting text stay in natural flow when the mobile keyboard opens', () => {
  const initializerStart = html.indexOf('function initSchoolLoginPad()');
  const initializerEnd = html.indexOf('async function handleUserLogin(e)', initializerStart);
  assert.ok(initializerStart >= 0 && initializerEnd > initializerStart);
  const initializer = html.slice(initializerStart, initializerEnd);
  assert.ok(initializer.includes('input.addEventListener("input"'));
  assert.ok(!initializer.includes('view.classList.add("login-keyboard-open")'));
  assert.ok(!initializer.includes('input.addEventListener("blur"'));

  const loginStyleStart = html.indexOf('<style id="oman-heritage-login-v1">');
  const loginStyleEnd = html.indexOf('</style>', loginStyleStart);
  const loginStyle = html.slice(loginStyleStart, loginStyleEnd);
  assert.ok(loginStyle.includes('.login-content{position:relative!important'));
  assert.ok(loginStyle.includes('.login-form{position:relative!important'));
  assert.ok(!loginStyle.includes('.login-form{position:absolute'));
});

test('login screen has no animated canvas or decorative motion controller', () => {
  const loginStart = html.indexOf('<div id="loginView"');
  const loginEnd = html.indexOf('<section id="uiReviewLauncher"', loginStart);
  const login = html.slice(loginStart, loginEnd);
  assert.equal(login.includes('schoolLoginSky'), false);
  assert.equal(login.includes('<canvas'), false);
  assert.equal(html.includes('function initSchoolLoginSky()'), false);
  assert.equal(html.includes('requestAnimationFrame(draw)'), false);
});

test("Chart.js is absent from cold-start scripts and loads only when chart views are opened", () => {
  assert.equal(html.includes('<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>'), false);
  assert.match(html, /function ensureChartJsLoaded\(\)/);
  assert.match(html, /script\.async = true/);
  const helperStart = html.indexOf("function ensureChartJsLoaded()");
  const helperEnd = html.indexOf("function destroyChart(", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  assert.match(html.slice(helperStart, helperEnd), /chartJsLoadPromise/);
  const chartFactoryStart = html.indexOf("function createChart(");
  const chartFactoryEnd = html.indexOf("function chartFont(", chartFactoryStart);
  assert.ok(chartFactoryStart >= 0 && chartFactoryEnd > chartFactoryStart);
  assert.match(html.slice(chartFactoryStart, chartFactoryEnd), /ensureChartJsLoaded\(\)/);
  const supervisionStart = html.indexOf("async function saLoadSupervisionTrend(");
  assert.ok(supervisionStart >= 0);
  assert.match(html.slice(supervisionStart, supervisionStart + 12000), /await ensureChartJsLoaded\(\)/);
  const analyticsStart = html.indexOf("async function updateAdvancedAnalytics()");
  assert.ok(analyticsStart >= 0);
  assert.match(html.slice(analyticsStart, analyticsStart + 900), /await ensureChartJsLoaded\(\)/);
});


test('native PIN field and initializer are present before the authentication handler', () => {
  const loginStart = html.indexOf('<div id="loginView"');
  const reviewStart = html.indexOf('<section id="uiReviewLauncher"', loginStart);
  const initializer = html.indexOf('function initSchoolLoginPad()');
  const handler = html.indexOf('async function handleUserLogin(e)');
  assert.ok(loginStart >= 0 && reviewStart > loginStart);
  assert.ok(initializer > reviewStart && handler > initializer);
  assert.ok(html.includes('id="schoolLoginPinInput"'));
  assert.ok(html.includes('inputmode="numeric"'));
  assert.ok(html.includes('enterkeyhint="go"'));
  assert.ok(html.includes('input.addEventListener("input"'));
});

test('touch-first devices use a static traditional login without animation dependencies', () => {
  const loginStart = html.indexOf('<div id="loginView"');
  const loginEnd = html.indexOf('<section id="uiReviewLauncher"', loginStart);
  const login = html.slice(loginStart, loginEnd);
  assert.equal(login.includes('sl-glow'), false);
  assert.equal(login.includes('sl-hero-float'), false);
  assert.match(html, /@media\(max-height:620px\)/);
  assert.match(html, /@media\(max-width:380px\)/);
});

test('early PIN bootstrap protects cold-start input without changing auth and lazy-loading paths', () => {
  const loginStart = html.indexOf('<div id="loginView"');
  const reviewStart = html.indexOf('<section id="uiReviewLauncher"', loginStart);
  const login = html.slice(loginStart, reviewStart);
  assert.ok(login.includes('Critical PIN interaction bootstrap'));
  assert.ok(login.includes('button.addEventListener("click", requestLogin, true)'));
  assert.ok(login.includes('form.addEventListener("submit", requestLogin, true)'));
  assert.ok(login.includes('if (event.key === "Enter") requestLogin(event)'));
  assert.ok(login.includes('جاري تهيئة النظام...'));
  assert.ok(html.includes('window.__schoolLoginEarlyPin?.ready(handleUserLogin)'));
  assert.ok(login.includes('loginHandler({ preventDefault() {} })'));
  assert.equal(login.includes('type="button" class="login-eye'),false);
  assert.equal(login.includes('schoolLoginPad'),false);
  assert.ok(html.includes('Chart.js is loaded on demand when a chart view is opened.'));
  assert.equal(html.includes('<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>'),false);
  assert.ok(html.includes('<script defer src="./timetable-pdf-import.js?v=20261225-static-cache-1"></script>'));
  assert.ok(html.includes('<script defer src="./reserve-workflow.js?v=20261207-native-date-picker-showpicker-2"></script>'));
  assert.equal(html.includes('<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>'),false);
  assert.equal(html.includes('window.supabase.createClient'),false);
});

test('PWA update releases use a new worker URL, fresh app-shell cache, and bounded activation sequence', () => {
  const appBuildVersion = html.match(/<meta name="app-build" content="([^"]+)"/)?.[1];
  const workerRegistration = html.match(/workerContainer\.register\("([^"]+)",\s*\{\s*updateViaCache:\s*"none"\s*\}\)/);
  assert.match(appBuildVersion ?? '', /^\d{4}-\d{2}-\d{2}-.+$/, 'app build marker must identify the current dated release');
  assert.ok(workerRegistration);
  const expectedWorkerVersion = appBuildVersion.replace(/^(\d{4})-(\d{2})-(\d{2})-/, "$1$2$3-");
  assert.equal(new URL(workerRegistration[1], "https://school.example/").searchParams.get("v"), expectedWorkerVersion);
  assert.match(sw, /const CACHE_NAME = 'abudujana-app-v\d+';/);
  assert.match(sw, /const RUNTIME_CACHE = 'abudujana-static-v\d+';/);
  const installStart = sw.indexOf("self.addEventListener('install'");
  const installEnd = sw.indexOf("self.addEventListener('activate'", installStart);
  const install = sw.slice(installStart, installEnd);
  assert.ok(install.includes("event.waitUntil"));
  assert.ok(install.indexOf("await Promise.race") < install.indexOf("await self.skipWaiting()"));
});

test('versioned local JavaScript and CSS use cache-first with network fallback for a new version', () => {
  const fetchStart = sw.indexOf("self.addEventListener('fetch'");
  const scriptStart = sw.indexOf("if (url.origin === self.location.origin && /\\.(?:js|css)$/.test(url.pathname))", fetchStart);
  const navigationStart = sw.indexOf("if (request.mode === 'navigate')", scriptStart);
  assert.ok(fetchStart >= 0 && scriptStart > fetchStart && navigationStart > scriptStart);
  const scriptRoute = sw.slice(scriptStart, navigationStart);
  assert.ok(scriptRoute.includes("const cached = await cache.match(request);"));
  assert.ok(scriptRoute.includes("const hasImmutableVersion = !!url.searchParams.get('v');"));
  assert.ok(scriptRoute.includes("if (hasImmutableVersion && cached) return cached;"));
  assert.ok(
    scriptRoute.indexOf("if (hasImmutableVersion && cached) return cached;") <
      scriptRoute.indexOf("fetchWithTimeout(request, 7000)"),
    "a cached, unchanged versioned asset must be returned before any network request"
  );
  assert.ok(scriptRoute.includes("Application script unavailable offline"));
  assert.equal(sw.includes("reserve-workflow"), false);
});

test('all local app and Exam Control JavaScript/CSS references carry an explicit version', () => {
  const assetPattern = /(?:src|href)\s*=\s*["']([^"']+\.(?:js|css)(?:\?[^"']*)?)["']/gi;
  for (const [name, source] of [["school app", html], ["Exam Control", examHtml]]) {
    const assets = [...source.matchAll(assetPattern)]
      .map(match => match[1])
      .filter(url => url.startsWith("./") || url.startsWith("/"));
    assert.ok(assets.length > 0, name + " must declare local script/style assets");
    const unversioned = assets.filter(url => !new URL(url, "https://school.example/").searchParams.has("v"));
    assert.deepEqual(unversioned, [], name + " local JS/CSS assets must be versioned before cache-first can safely reuse them");
  }
});

test('PWA activation preserves caches owned by other apps on the same origin', () => {
  const activateStart = sw.indexOf("self.addEventListener('activate'");
  const activateEnd = sw.indexOf("function isSupabaseRequest", activateStart);
  const activate = sw.slice(activateStart, activateEnd);
  assert.ok(activate.includes("key.startsWith('abudujana-app-')"));
  assert.ok(activate.includes("key.startsWith('abudujana-static-')"));
  assert.ok(activate.includes("isSchoolAppCache(key)"));
});

test('login screen is never reloaded or covered by a PWA update notice during PIN entry', () => {
  const updateStart = html.indexOf("const hadControllerAtStartup = Boolean(navigator.serviceWorker.controller);");
  const updateEnd = html.indexOf("  // Register immediately instead of waiting for window.load", updateStart);
  const lifecycle = html.slice(updateStart, updateEnd);
  assert.ok(lifecycle.includes('document.body.classList.contains("login-mode")'));
  const loginBranchStart = lifecycle.indexOf("if (loginIsVisible)");
  const loginBranchEnd = lifecycle.indexOf("    showPwaUpdateNotice();", loginBranchStart);
  const loginBranch = lifecycle.slice(loginBranchStart, loginBranchEnd);
  assert.ok(loginBranch.includes("pwaUpdatePendingDuringLogin = true;"));
  assert.doesNotMatch(loginBranch, /window\\.location\\.reload\\(\\)/);
  assert.ok(lifecycle.includes("window.__schoolPwaNotifyLoginComplete = ()"));
  assert.ok(lifecycle.includes('if (document.body.classList.contains("login-mode")) return'));
  assert.ok(lifecycle.includes("pointer-events:none"));
  assert.ok(lifecycle.includes('noticeActions.style.pointerEvents = "auto"'));
  assert.ok(lifecycle.includes('notice.querySelector("[data-pwa-refresh]")?.addEventListener("click", () => window.location.reload())'));
});

test('login button never submits the browser form and intercepts early taps safely', () => {
  const loginStart = html.indexOf('<div id="loginView"');
  const loginEnd = html.indexOf('<section id="uiReviewLauncher"', loginStart);
  const login = html.slice(loginStart, loginEnd);
  assert.match(login, /<form id="schoolLoginForm"[^>]*action="javascript:void\\(0\\)" novalidate autocomplete="off"/);
  assert.match(login, /<button type="button" class="login-submit-btn" id="loginSubmitBtn">/);
  assert.ok(login.includes('button.addEventListener("click", requestLogin, true)'));
  assert.ok(login.includes('form.addEventListener("submit", requestLogin, true)'));
  assert.equal(login.includes('id="login-eye"'),false);
  assert.equal(login.includes('schoolLoginPad'),false);
  const handler = html.slice(html.indexOf("async function handleUserLogin(e)"), html.indexOf("async function findUserByPinWithRecord"));
  assert.ok(handler.includes('action: "app_login", pin'));
  assert.ok(!handler.includes('showToast("أهلاً بك: " + activeUser.name, "success")'));
  assert.ok(handler.includes('setSchoolLoginPin("")'));
});


