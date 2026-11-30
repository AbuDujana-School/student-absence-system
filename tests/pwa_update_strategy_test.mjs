import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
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

test('service worker updates rotate both application caches', () => {
  assert.match(sw, /abudujana-app-v75/);
  assert.match(sw, /abudujana-static-v80/);
  assert.ok(sw.includes('./teacher-attendance-compliance-data.js?v=20261129-server-attendance-1'));
  assert.ok(sw.includes('./teacher-attendance-compliance.js?v=20261129-independent-admin-1'));
  assert.ok(sw.includes('./admin-comprehensive-absence-report-data.js?v=20261129-range-reader-2'));
  assert.match(sw, /fetch\(request,\s*\{\s*cache:\s*'no-store'/);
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


test('app entry is a direct display-only PIN gate with both school-logo positions', () => {
 const start=html.indexOf('<div id="loginView"'),end=html.indexOf('<!-- Critical PIN interaction bootstrap',start);
 assert.ok(start>=0&&end>start);const login=html.slice(start,end);
 assert.doesNotMatch(html,/id="schoolSplash"|dismissSchoolSplash|function closeSplash/);
 assert.doesNotMatch(login,/<(?:input|textarea)\b|contenteditable/i);
 assert.equal((login.match(/src="\.\/logo\.png"/g)||[]).length,2);
 assert.match(login,/id="schoolLoginPad"/);assert.match(login,/type="submit"[^>]*id="loginSubmitBtn"/);
 assert.match(html,/SCHOOL_LOGIN_PIN_MIN_LENGTH=4/);assert.match(html,/SCHOOL_LOGIN_PIN_MAX_LENGTH=20/);
 assert.match(html,/event\.key==="Backspace"/);assert.match(html,/event\.key==="Enter"/);assert.match(html,/Numpad\[0-9\]/);
 assert.ok(html.includes('document.body.classList.add("login-mode")'));
 assert.equal(manifest.start_url,"./index.html");assert.match(sw,/'\.\/logo\.png'/);
 assert.deepEqual([...logo.subarray(0,8)],[137,80,78,71,13,10,26,10],"school logo must be a valid PNG file");
});

test('PIN gate responsive layout removes helper text, shows only filled dots, and uses desktop landscape columns', () => {
  const loginStart = html.indexOf('<div id="loginView"');
  const loginEnd = html.indexOf('<section id="uiReviewLauncher"', loginStart);
  const login = html.slice(loginStart, loginEnd);
  const rendererStart = html.indexOf('function renderSchoolLoginPin()');
  const rendererEnd = html.indexOf('function setSchoolLoginPin(', rendererStart);
  const renderer = html.slice(rendererStart, rendererEnd);
  assert.ok(login.includes('<span>الرقم السري</span>'));
  assert.ok(!login.includes('schoolLoginShow'));
  assert.ok(!login.includes('schoolLoginHint'));
  assert.ok(!login.includes('أدخل الرمز ثم اضغط موافق'));
  assert.ok(!login.includes('تظهر أربع خانات'));
  assert.ok(renderer.includes('const count=schoolLoginPinCode.length'));
  assert.ok(renderer.includes('for(let i=0;i<count;i++)'));
  assert.ok(!renderer.includes('data-digit'));
  assert.ok(!renderer.includes('revealed'));
  assert.ok(html.includes('@media(max-width:759px)'));
  assert.ok(html.includes('@media(min-width:760px)'));
  assert.ok(html.includes('grid-template-columns:minmax(0,1fr) minmax(340px,440px)'));
  assert.ok(html.includes('min-height:100dvh'));
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(!head.includes('<script src='));
  const libs = html.indexOf('<script defer src="https://cdn.tailwindcss.com">');
  const core = html.indexOf('/* ============ Supabase & Crypto config ============ */');
  assert.ok(libs > 0 && core > libs);
  assert.equal(manifest.background_color, '#04121f');
  assert.equal(manifest.theme_color, '#04121f');
});

test('PIN gate structure, responsive layout, and masked-dot display remain valid', () => {
 const head=html.slice(0,html.indexOf('</head>'));
 assert.equal((head.match(/<style/g)||[]).length,head.split('</style>').length-1,'all head style tags must close before </head>');
 const bodyStart=html.indexOf('<body');
 const loginStart=html.indexOf('<div id="loginView"');
 assert.ok(bodyStart>0&&loginStart>bodyStart);
 assert.ok(loginStart<html.indexOf('</main>',loginStart));
 const login=html.slice(loginStart,html.indexOf('<section id="uiReviewLauncher"',loginStart));
 const renderer=html.slice(html.indexOf('function renderSchoolLoginPin()'),html.indexOf('function setSchoolLoginPin('));
 assert.ok(login.includes('<span>الرقم السري</span>'));
 assert.ok(!login.includes('schoolLoginShow'));
 assert.ok(!login.includes('schoolLoginHint'));
 assert.ok(!login.includes('أدخل الرمز ثم اضغط موافق'));
 assert.ok(!login.includes('تظهر أربع خانات'));
 assert.ok(renderer.includes('const count=schoolLoginPinCode.length'));
 assert.ok(renderer.includes('for(let i=0;i<count;i++)'));
 assert.ok(!renderer.includes('data-digit'));
 assert.ok(!renderer.includes('revealed'));
 assert.ok(html.includes('@media(max-width:759px)'));
 assert.ok(html.includes('@media(min-width:760px)'));
 assert.ok(html.includes('grid-template-columns:minmax(0,1fr) minmax(340px,440px)'));
 assert.ok(html.includes('min-height:100dvh'));
 assert.ok(!head.includes('<script src='));
 assert.equal(manifest.background_color,'#04121f');
 assert.equal(manifest.theme_color,'#04121f');
 assert.equal(manifest.orientation,'any');
});


test('PIN gate uses the full available phone viewport without shrinking touch controls or locking vertical scroll', () => {
  const firstPaintStart = html.indexOf('<style id="login-first-paint">');
  const firstPaintEnd = html.indexOf('</style>', firstPaintStart) + 8;
  const responsiveStart = html.indexOf('<style id="premium-pin-responsive-layout">');
  const responsiveEnd = html.indexOf('</style>', responsiveStart) + 8;
  const firstPaint = html.slice(firstPaintStart, firstPaintEnd);
  const responsive = html.slice(responsiveStart, responsiveEnd);
  assert.ok(firstPaint.includes('overflow-y:auto'));
  assert.ok(!firstPaint.includes('overflow:hidden'));
  assert.ok(responsive.includes('@media(max-width:759px)'));
  assert.ok(responsive.includes('flex-direction:column'));
  assert.ok(responsive.includes('width:100%;max-width:560px'));
  assert.ok(responsive.includes('min-height:100svh'));
  assert.ok(responsive.includes('overflow-y:auto!important'));
  assert.ok(responsive.includes('height:clamp(54px,7dvh,66px)'));
  assert.ok(responsive.includes('font-size:clamp(18px,4.7vw,24px)'));
  assert.ok(responsive.includes('@media(min-width:760px)'));
  assert.ok(responsive.includes('grid-template-columns:minmax(0,1fr) minmax(340px,440px)'));
  assert.doesNotMatch(responsive, /max-height:620px|\\.sl-key\\{height:36px|\\.sl-key\\{font-size:9px/);
  assert.ok(html.includes('2026-11-30-iphone16-pwa-update-1'));
  assert.ok(html.includes('sw.js?v=20261130-iphone16-pwa-update-1'));
});

test('login sky animation is throttled and stops outside the visible PIN screen', () => {
  const start = html.indexOf('function initSchoolLoginSky()');
  const end = html.indexOf('function initSchoolLoginPad()', start);
  assert.ok(start >= 0 && end > start, 'login sky controller must exist');
  const sky = html.slice(start, end);
  assert.match(sky, /const shouldAnimate=\(\)=>!reduced&&!document\.hidden&&!view\.classList\.contains\("hidden"\)&&document\.body\.classList\.contains\("login-mode"\)/);
  assert.match(sky, /if\(!reduced&&t-lastFrameAt<32\)/, 'canvas work should be capped near 30 frames per second');
  assert.match(sky, /new MutationObserver\(syncAnimationState\)/);
  assert.match(sky, /observer\.observe\(view/);
  assert.match(sky, /observer\.observe\(document\.body/);
  assert.match(sky, /document\.addEventListener\("visibilitychange",syncAnimationState\)/);
  assert.match(sky, /const stop=\(\)=>\{if\(frame\)cancelAnimationFrame\(frame\)/);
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


test('the PIN bootstrap runs immediately after the login markup, before the remaining application shell', () => {
  const loginStart = html.indexOf('<div id="loginView"');
  const reviewStart = html.indexOf('<section id="uiReviewLauncher"', loginStart);
  const bridgeStart = html.indexOf('<!-- Critical PIN interaction bootstrap');
  const bridgeEnd = html.indexOf('</script>', bridgeStart);
  const tailwind = html.indexOf('<script defer src="https://cdn.tailwindcss.com">');
  assert.ok(loginStart >= 0 && reviewStart > loginStart);
  assert.ok(bridgeStart > loginStart && bridgeEnd > bridgeStart && bridgeEnd < reviewStart);
  assert.ok(tailwind > reviewStart, 'optional application dependencies must remain after the early keypad bridge');
});

test('iOS WebKit and touch-first mobile devices use a static login sky while desktop retains normal motion', () => {
  const start = html.indexOf('function initSchoolLoginSky()');
  const end = html.indexOf('function initSchoolLoginPad()', start);
  assert.ok(start >= 0 && end > start);
  const sky = html.slice(start, end);
  assert.ok(sky.includes('window.matchMedia?.("(hover: none) and (pointer: coarse)")?.matches'));
  assert.ok(sky.includes('document.documentElement.classList.contains("ios-webkit-device")'));
  assert.match(sky, /if\(reduced\)draw\(1000\)/, 'touch-first mobile login backgrounds should be rendered once without an animation loop');
  assert.match(html, /@media \(hover: none\) and \(pointer: coarse\)/);
  const mobileMotion = html.slice(html.indexOf('<style id="touch-mobile-login-motion-optimization">'), html.indexOf('</style>', html.indexOf('<style id="touch-mobile-login-motion-optimization">')));
  assert.match(mobileMotion, /\.sl-hero-float[\s\S]*animation: none !important/);
});
test('fast PIN bootstrap remains isolated from authentication and preserves the current lazy-chart path', () => {
  const bridgeStart = html.indexOf('Critical PIN interaction bootstrap');
  const tailwind = html.indexOf('<script defer src="https://cdn.tailwindcss.com">');
  const supabase = html.indexOf('<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>');
  assert.ok(bridgeStart >= 0 && tailwind > bridgeStart && supabase > tailwind);
  const bridgeScriptStart = html.indexOf("<script>", bridgeStart);
  const bridgeScriptEnd = html.indexOf("</script>", bridgeScriptStart);
  const bridge = html.slice(bridgeStart, bridgeScriptEnd + "</script>".length);
  assert.match(bridge, /__schoolLoginEarlyPin/);
  assert.ok(bridge.includes('pad.addEventListener("click"'));
  assert.match(bridge, /__schoolLoginEarlySubmitRequested/);
  assert.ok(bridge.includes('form.onsubmit = function'));
  assert.doesNotMatch(bridge, /supabase|app_login/i);
  assert.ok(html.includes('window.__schoolLoginPinApi={append:appendSchoolLoginDigit,remove:deleteSchoolLoginDigit,submit:handleUserLogin};'));
  assert.ok(html.includes('window.__schoolLoginEarlyPinClear'));
  assert.ok(html.includes('Chart.js is loaded on demand when a chart view is opened.'));
  assert.equal(html.includes('<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>'), false);
  assert.ok(html.includes('<script defer src="./timetable-pdf-import.js"></script>'));
  assert.ok(html.includes('<script defer src="./reserve-workflow.js?v=20261125-reserve-saved-review-edit-1"></script>'));
  assert.ok(html.includes('<script defer src="./teacher-attendance-compliance-data.js?v=20261129-server-attendance-1"></script>'));
  assert.ok(html.includes('<script defer src="./teacher-attendance-compliance.js?v=20261129-independent-admin-1"></script>'));
  assert.ok(html.includes('<script defer src="./admin-report-center-adapters.js?v=20261129-duty-teacher-lateness-1"></script>'));
  assert.ok(html.includes('<script defer src="./admin-comprehensive-absence-report-data.js?v=20261129-range-reader-2"></script>'));
  assert.ok(html.includes('window.tailwind = window.tailwind || {}; window.tailwind.config = { darkMode: \'class\' };'));
  assert.ok(html.includes('<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>'));
});

test('PWA update releases use a new worker URL, fresh app-shell cache, and bounded activation sequence', () => {
  const appBuildVersion = html.match(/<meta name="app-build" content="([^"]+)"/)?.[1];
  const workerRegistration = html.match(/workerContainer\.register\("([^"]+)",\s*\{\s*updateViaCache:\s*"none"\s*\}\)/);
  assert.ok(appBuildVersion?.includes('2026-11-30-iphone16-pwa-update-1'));
  assert.ok(workerRegistration);
  const expectedWorkerVersion = appBuildVersion.replace(/^(\d{4})-(\d{2})-(\d{2})-/, "$1$2$3-");
  assert.equal(new URL(workerRegistration[1], "https://school.example/").searchParams.get("v"), expectedWorkerVersion);
  assert.match(sw, /abudujana-app-v75/);
  assert.match(sw, /abudujana-static-v80/);
  const installStart = sw.indexOf("self.addEventListener('install'");
  const installEnd = sw.indexOf("self.addEventListener('activate'", installStart);
  const install = sw.slice(installStart, installEnd);
  assert.ok(install.includes("event.waitUntil"));
  assert.ok(install.indexOf("await Promise.race") < install.indexOf("await self.skipWaiting()"));
});

test('PWA activation preserves caches owned by other apps on the same origin', () => {
  const activateStart = sw.indexOf("self.addEventListener('activate'");
  const activateEnd = sw.indexOf("function isSupabaseRequest", activateStart);
  const activate = sw.slice(activateStart, activateEnd);
  assert.ok(activate.includes("key.startsWith('abudujana-app-')"));
  assert.ok(activate.includes("key.startsWith('abudujana-static-')"));
  assert.ok(activate.includes("isSchoolAppCache(key)"));
});

test('login screen is never covered by the PWA update notice after a worker takeover', () => {
  const updateStart = html.indexOf("const hadControllerAtStartup = Boolean(navigator.serviceWorker.controller);");
  const updateEnd = html.indexOf("  // Register immediately instead of waiting for window.load", updateStart);
  const lifecycle = html.slice(updateStart, updateEnd);
  assert.ok(lifecycle.includes('document.body.classList.contains("login-mode")'));
  assert.ok(lifecycle.includes("if (loginIsVisible)") && lifecycle.includes("window.location.reload()"));
  assert.ok(lifecycle.includes('if (document.body.classList.contains("login-mode")) return'));
  assert.ok(lifecycle.includes("pointer-events:none"));
  assert.ok(lifecycle.includes('noticeActions.style.pointerEvents = "auto"'));
});

test('iPhone PIN submit has a pointerup path and coalesces the click generated by the same touch', () => {
  const marker = "Critical PIN interaction bootstrap";
  const start = html.indexOf(marker);
  const end = html.indexOf("</script>", start);
  const bridge = html.slice(start, end);
  assert.ok(bridge.includes('submitButton.addEventListener("pointerup"'));
  assert.ok(bridge.includes('event.pointerType === "touch"'));
  assert.ok(bridge.includes('submitButton.addEventListener("click", submitExistingLoginForm, true)'));
  assert.ok(bridge.includes("now - lastSubmitActivationAt < 650"));
  assert.ok(bridge.includes("if (button.dataset.digit || button.dataset.pinAction) lastSubmitActivationAt = 0"));
});
