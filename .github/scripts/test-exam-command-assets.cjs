#!/usr/bin/env node
'use strict';

// Keep the standalone asset-version expectations aligned with exam-command.html.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('exam-command.html', 'utf8');
const css = fs.readFileSync('exam-command.css', 'utf8');

const dashboardCss = fs.readFileSync('pearl-emerald-royale.css', 'utf8');
const dashboardPaletteUrl = './pearl-emerald-royale.css?v=20261220-dashboard-palette-2';
assert.ok(dashboardCss.includes('linear-gradient(135deg, #087C5D 0%, #086B53 54%, #064B3E 100%)') &&
  !dashboardCss.includes('linear-gradient(135deg, #51427F'),
  'Student Affairs dashboard card must use the emerald palette rather than legacy purple.');
assert.ok(dashboardCss.includes('linear-gradient(135deg, #B7862B 0%, #95691F 56%, #68491B 100%)') &&
  !dashboardCss.includes('linear-gradient(135deg, #87486F'),
  'Morning assembly dashboard card must use the gold/bronze palette rather than legacy purple-pink.');
assert.ok(dashboardCss.includes('html.dark body:not(.login-mode) #studentAffairsDashboardCard .text-emerald-100') &&
  dashboardCss.includes('color:#E8FFF4!important'),
  'Student Affairs card support text and icons must retain readable contrast in dark mode.');

assert.ok(!css.toLowerCase().includes('#6366f1') && !css.toLowerCase().includes('#eef2ff') &&
  !css.toLowerCase().includes('rgba(99, 102, 241'),
  'Exam Control must not retain legacy indigo/purple background accents.');

const core = fs.readFileSync('exam-command-core.js', 'utf8');
const dateUtils = fs.readFileSync('exam-command-date-utils.js', 'utf8');
const rules = fs.readFileSync('exam-command-rules.js', 'utf8');
const viewer = fs.readFileSync('exam-command-viewer.js', 'utf8');
const reports = fs.readFileSync('exam-command-reports.js', 'utf8');
const allocation = fs.readFileSync('exam-command-allocation.js', 'utf8');
const fairness = fs.readFileSync('exam-command-fairness.js', 'utf8');
const uiHelpers = fs.readFileSync('exam-command-ui-helpers.js', 'utf8');
const dashboard = fs.readFileSync('exam-command-dashboard.js', 'utf8');
const resultsView = fs.readFileSync('exam-command-results-view.js', 'utf8');
const managementView = fs.readFileSync('exam-command-management-view.js', 'utf8');
const dialogViews = fs.readFileSync('exam-command-dialog-views.js', 'utf8');
const cloud = fs.readFileSync('exam-command-cloud.js', 'utf8');
const distributionManager = fs.readFileSync('exam-command-distribution-manager.js', 'utf8');
const interactiveEditor = fs.readFileSync('exam-command-interactive-editor.js', 'utf8');
const movementEngine = fs.readFileSync('exam-command-assignment-movement-engine.js', 'utf8');
const specialCommittee = fs.readFileSync('exam-command-special-committee.js', 'utf8');
const floorMonitorManager = fs.readFileSync('exam-command-floor-monitor-manager.js', 'utf8');
assert.ok(floorMonitorManager.includes('normalizeSubjectKey(item.subjectKey || \'\') === subject.subjectKey') &&
  floorMonitorManager.includes('human-readable legacy spelling') &&
  floorMonitorManager.includes('data-fm-save-day'),
  'The floor-monitor manager must normalize saved legacy subject keys before rebuilding a day, preserving older names when the day is saved');
const reserveManager = fs.readFileSync('exam-command-reserve-manager.js', 'utf8');
const payloadValidation = fs.readFileSync('supabase/functions/exam-control/payload-validation.ts', 'utf8');
const edge = fs.readFileSync('supabase/functions/exam-control/index.ts', 'utf8');
const printGates = fs.readFileSync('exam-command-print-gates.js', 'utf8');
const officialPrintCenter = fs.readFileSync('exam-command-print-center.js', 'utf8');
const browserTests = fs.readFileSync('tests/exam_control_browser.spec.cjs', 'utf8');
// Exercise the real deferred-focus callback without requiring Chromium.
// The browser regression additionally delays the actual timer in the popup.
{
  const source = officialPrintCenter.slice(officialPrintCenter.indexOf('function dialog(title)')).match(/popup\.setTimeout\(function(?: focusSignatureDialog)?\(\)\{[\s\S]*?form\.querySelector\('input,select,button'\)[\s\S]*?\},0\);/);
  assert.ok(source, 'Signature editor must retain initial focus scheduling');
  const first = {};
  const manual = {};
  const outside = {};
  function runFocus({ hidden = false, mounted = true, active = outside } = {}) {
    let focused = active;
    let deferred;
    first.focus = () => { focused = first; };
    const form = { contains: node => node === manual || node === first, querySelector: () => first };
    const panel = { hidden, contains: node => mounted && node === form };
    vm.runInNewContext(source[0], {
      form, panel, doc: { activeElement: active },
      popup: { setTimeout: callback => { deferred = callback; } }
    });
    assert.equal(typeof deferred, 'function');
    deferred();
    return focused;
  }
  assert.equal(runFocus({ active: manual }), manual, 'Deferred initial focus must not steal manual input focus');
  assert.equal(runFocus({ mounted: false }), outside, 'A replaced dialog must not regain focus');
  assert.equal(runFocus({ hidden: true }), outside, 'A closed dialog must not regain focus');
  assert.equal(runFocus(), first, 'An untouched current dialog still receives initial focus');
}

const examControlIntegration = fs.readFileSync('exam-control-integration.js', 'utf8');
const homeHtml = fs.readFileSync('index.html', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');
assert.ok(homeHtml.includes(dashboardPaletteUrl) && sw.includes(dashboardPaletteUrl),
  'The dashboard palette asset URL must match between the home page and the Service Worker.');


// Parse every executable inline script in the exam page. This catches syntax
// errors that otherwise prevent the entire Exam Control boot sequence.
const inlineExamScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(match => !/\bsrc\s*=/.test(match[1]) &&
    !/\btype\s*=\s*["'](?:application\/json|application\/ld\+json|text\/template)/i.test(match[1]));
assert.ok(inlineExamScripts.length > 0, 'Exam Control must include an executable inline boot script');
inlineExamScripts.forEach((match, index) => {
  new vm.Script(match[2], { filename: 'exam-command.html:inline-' + (index + 1) });
});
assert.equal((html.match(/function executePrint\(/g) || []).length, 1,
  'Exam Control must define the Grade 12 print route only once');
assert.ok(html.includes('function downloadRenderedPrintAreaPdf(') && !html.includes('window.print();'),
  'The independent Grade 12 and daily print routes must download local PDF files rather than invoke native printing.');

const stylesheetHref = './exam-command.css?v=20261228-admin-duty-exceptions-2';
const coreScriptHref = './exam-command-core.js?v=20261214-science-directory-1';
const dateUtilsScriptHref = './exam-command-date-utils.js?v=20261212-date-utils-2';
const rulesScriptHref = './exam-command-rules.js?v=20261229-general-admin-exception-2';
const viewerScriptHref = './exam-command-viewer.js?v=20261216-committee-overrides-1';
const reportsScriptHref = './exam-command-reports.js?v=20261218-grade12-paid-print-1';
const allocationScriptHref = './exam-command-allocation.js?v=20261219-release-independent-fairness-1';
const fairnessScriptHref = './exam-command-fairness.js?v=20261212-fairness-1';
const uiHelpersScriptHref = './exam-command-ui-helpers.js?v=20261219-subject-release-dates-1';
const dashboardScriptHref = './exam-command-dashboard.js?v=20261218-render-reuse-1';
const resultsViewScriptHref = './exam-command-results-view.js?v=20261216-committee-overrides-1';
const managementViewScriptHref = './exam-command-management-view.js?v=20261219-teacher-release-groups-2';
const dialogViewsScriptHref = './exam-command-dialog-views.js?v=20261217-cross-day-exchange-2';
const cloudScriptHref = './exam-command-cloud.js?v=20261231-exam-perf-1';
const printGatesScriptHref = './exam-command-print-gates.js?v=20261214-unconditional-print-2';
const distributionManagerScriptHref = './exam-command-distribution-manager.js?v=20261231-exam-perf-1';
const movementEngineScriptHref = './exam-command-assignment-movement-engine.js?v=20261222-cross-duty-rotation-1';
const interactiveEditorScriptHref = './exam-command-interactive-editor.js?v=20261231-exam-perf-1';
const floorMonitorManagerScriptHref = './exam-command-floor-monitor-manager.js?v=20261224-floor-monitor-reserve-checklist-1';
const reserveManagerScriptHref = './exam-command-reserve-manager.js?v=20261231-exam-perf-1';
const pdfEngineScriptHref = './assets/vendor/html2pdf.bundle.min.js?v=20261225-local-pdf-1';
const officialPrintCenterScriptHref = './exam-command-print-center.js?v=20261231-signature-focus-1';
const signatureExceptionPlanScriptHref = './exam-command-signature-exception-plan.js?v=20261229-general-admin-exception-2';
const pdfEngine = fs.readFileSync('assets/vendor/html2pdf.bundle.min.js', 'utf8');
const pdfEngineLicense = fs.readFileSync('assets/vendor/html2pdf.LICENSE', 'utf8');
const pdfThirdPartyLicenses = fs.readFileSync('assets/vendor/html2pdf.bundle.min.js.LICENSE.txt', 'utf8');
assert.ok(html.includes(pdfEngineScriptHref) && sw.includes(pdfEngineScriptHref) &&
  pdfEngine.length > 500000 && pdfEngine.includes('html2pdf') &&
  pdfEngineLicense.includes('MIT License') && pdfThirdPartyLicenses.includes('MIT License'),
  'The local PDF engine and its license notices must be complete, loaded before Print Center, and precached for offline use.');
assert.ok(html.includes('src="' + signatureExceptionPlanScriptHref + '"') &&
  sw.includes("'" + signatureExceptionPlanScriptHref + "'") &&
  html.indexOf(signatureExceptionPlanScriptHref) < html.indexOf(officialPrintCenterScriptHref),
  'The official signature exception planner must load before the print center and be cached for offline use.');
assert.ok(html.includes('let examDailySignaturePreviewApprovalInProgress = false;') &&
  html.includes('function isExamDailySignaturePreviewApproval()') &&
  html.includes('get canShowSignaturePreviewApproval()') &&
  html.includes('function dailySignaturePreviewApprovalBlockReason()') &&
  html.includes('(EXAM_COMMITTEES_VIEWER_MODE && !scopedSignatureApproval)') &&
  html.includes('isExamDailySignaturePreviewApproval()'),
  'Daily signature approval from the viewer route must use a short-lived General Admin-only capability; all other viewer-route writes remain blocked.');
assert.ok(html.includes('get isDailySignaturePreviewApprovalInProgress()') &&
  specialCommittee.includes('canManageDailySignaturePreviewApproval') &&
  specialCommittee.includes('window.ExamDistributionWorkspace?.isDailySignaturePreviewApprovalInProgress === true'),
  'Special-committee staging may use the viewer route only inside the parent General Admin signature approval transaction.');
assert.ok(officialPrintCenter.includes('if (draft.canShowApproval === true)') &&
  officialPrintCenter.includes('approvalButton.disabled = draft.canApproveOfficial !== true;') &&
  officialPrintCenter.includes('الحفظ الرسمي غير متاح حالياً:') &&
  officialPrintCenter.includes('approvalBlockReason'),
  'The daily signature preview must show the General Admin approval control and explain why it is disabled.');
assert.ok(html.includes("failureStage:'schedule-validation'") &&
  html.includes("failureStage:'independent-duty-validation'") &&
  html.includes("failureStage:'cloud-commit'") &&
  html.includes("failureStage:'local-checkpoint'") &&
  html.includes("logAudit(\n            'تعذر اعتماد استثناءات كشف المراقبة اليومي'") &&
  html.includes("failedApprovalResult.draftPersisted = paused === true") &&
  html.includes("const safeFailureReasonByStage = {") &&
  html.includes("لم تُنسخ أسماء أو معرفات معلمين إلى سجل التشخيص"),
  'A failed daily-signature approval must record its validation stage in the isolated draft and preserve the official snapshot.');
assert.ok(officialPrintCenter.includes('سيبدأ الآن فحص التعديل والتحقق من شروط الاعتماد') &&
  officialPrintCenter.includes('لن يصبح التعديل رسمياً إلا بعد ظهور رسالة') &&
  officialPrintCenter.includes('لم يُعتمد التعديل رسمياً: ') &&
  officialPrintCenter.includes('تم حفظ نسخة التعديل في المسودة للمراجعة') &&
  !officialPrintCenter.includes('سيُحفظ هذا التعديل في التوزيع الرسمي'),
  'The daily signature preview must not promise an official save before validation and must clearly distinguish rejected drafts from confirmed approvals.');
assert.ok(/const CACHE_NAME = ['"]abudujana-app-v\d+['"]/.test(sw) &&
  sw.includes(officialPrintCenterScriptHref) &&
  html.includes('src="' + officialPrintCenterScriptHref + '"'),
  'The new approval-diagnostics asset must be versioned consistently in HTML and the Service Worker.');
assert.ok(officialPrintCenterScriptHref.endsWith('20261231-signature-focus-1') &&
  officialPrintCenter.includes("root.addEventListener('touchend',dispatchPrintCenterTouch") &&
  officialPrintCenter.includes("root.addEventListener('pointerup'") &&
  officialPrintCenter.includes("if (officialAction) return;") &&
  officialPrintCenter.includes("source:'section-click'") &&
  officialPrintCenter.includes("function previewOfficialPopupFromSnapshot(kind, snapshotDates, snapshotHtml, autoDownload)") &&
  officialPrintCenter.includes("function fitPopupPreview()") &&
  officialPrintCenter.includes("mode:'independent-popup'") &&
  officialPrintCenter.includes("function downloadOfficialPdfInPopup(popup, kind, dates, autoClose, downloadButton)") &&
  officialPrintCenter.includes("engine = popup && popup.html2pdf") &&
  officialPrintCenter.includes("sameDocument:printableRoot.ownerDocument === doc") &&
  officialPrintCenter.includes("outputPdf('blob')") &&
  officialPrintCenter.includes("audit.nonWhiteSamples < 1") &&
  officialPrintCenter.includes("var boundedFontPromise = new Promise(function (resolve)") &&
  officialPrintCenter.includes("fontWaitTimedOut = true") &&
  officialPrintCenter.includes("Promise.resolve(boundedFontPromise).then(function ()") &&
  officialPrintCenter.includes("var pdfFontPreparationPromise = (function () {") &&
  officialPrintCenter.includes("function bufferToBase64(buffer)") &&
  officialPrintCenter.includes("data:font/woff2;base64,' + bufferToBase64(buffer)") &&
  officialPrintCenter.includes("popup.document.fonts.load") &&
  officialPrintCenter.includes("pdfFontPreparationDiagnostic.ready = true") &&
  officialPrintCenter.includes("pdfFontPreparationDiagnostic.ready === true") &&
  officialPrintCenter.includes("explicitFontPreparation") &&
  officialPrintCenter.includes("لم يتم تنزيل ملف فارغ") &&
  officialPrintCenter.includes("function downloadOfficialPdfFromSnapshot(kind, existingFrame, snapshotDates, snapshotHtml)") &&
  officialPrintCenter.includes("previewOfficialPopupFromSnapshot(kind,dates,snapshotHtml,true)") &&
  officialPrintCenter.includes("function safeRefreshDateOptions()") &&
  !officialPrintCenter.includes("function writePdfFrameFallback()") &&
  !officialPrintCenter.includes("left:-12000px") &&
  !officialPrintCenter.includes("official-print-preview-dialog") &&
  !officialPrintCenter.includes("printWindow.print()"),
  'The print-center asset must preserve touch routing and render PDF in the same visible preview document, rejecting empty raster output');
assert.ok(officialPrintCenter.includes('function buildNativeSignatureDocx(') &&
  officialPrintCenter.includes('function signatureWordMainTable(') &&
  officialPrintCenter.includes('function signatureWordDutySection(') &&
  officialPrintCenter.includes('function createSignatureDocx(') &&
  officialPrintCenter.includes('function zipWordParts(') &&
  officialPrintCenter.includes('data-official-word-kind="signature"') &&
  officialPrintCenter.includes('<w:bidiVisual/>') &&
  officialPrintCenter.includes("row.classList.contains('sig-row-even') ? 'F4F6FA' : 'FFFFFF'") &&
  officialPrintCenter.includes('Noto Kufi Arabic') &&
  !officialPrintCenter.includes('Target="word/afchunk.html"'),
  'The daily signature DOCX must use native editable Word tables with the PDF palette, RTL direction and font families.');
assert.match(officialPrintCenter, /hours: 'كشف رصد ساعات المراقبة الفعلية'/,
  'The hours report must use the exact PDF document title.');
assert.match(officialPrintCenter, /أيام المراقبة<\/th>/,
  'The hours report must not add unique-date wording to the day heading.');
assert.match(officialPrintCenter, /class="oh-kpis"[\s\S]*?actualExamDayCount[\s\S]*?grade12TeacherCount/,
  'All four workload KPIs must be calculated from the current report model.');
assert.match(interactiveEditor, /const values=\[[\s\S]*?مكلفون بالثاني عشر[\s\S]*?\];/,
  'The interactive hours report must expose exactly four KPI cards.');
assert.match(interactiveEditor, /function committeeHours\(record\)[\s\S]*?defaultCommitteeHours/,
  'Interactive matrix and workload totals must use the shared committee-hour fallback.');
assert.match(interactiveEditor, /monitoringQuotaHours\(\)[\s\S]*?defaultQuotaHours/,
  'Interactive hours progress must use the common configured monitoring quota.');
assert.match(interactiveEditor, /getExamSchoolDisplayContext\?\.\(\)/,
  'Interactive school and ministry headings must come from shared school metadata.');
assert.match(officialPrintCenter, /schoolDisplayContext\(\)[\s\S]*?officialLines/,
  'Print Center official headers must use the same school identity source.');
assert.match(officialPrintCenter, /reportCommitteeMinutes\(record\)[\s\S]*?fallbackMinutes/,
  'Missing committee duration must use the one configured report fallback.');
assert.match(officialPrintCenter, /oh-total-progress/,
  'The hours report must include a relative total-hours progress bar.');
assert.match(officialPrintCenter, /function downloadOfficialPdfInPopup[\s\S]*?blob\.type !== 'application\/pdf'/,
  'Official print must validate the PDF Blob produced from the standalone preview document before download.');
assert.match(officialPrintCenter, /audit\.canvasCount < 1 \|\| audit\.nonWhiteSamples < 1/,
  'Official print must refuse to download a PDF when the actual rendered canvas is blank.');
assert.ok(officialPrintCenter.includes("var pdfPageInsetMm = kind === 'matrix' ? 4.5 : (kind === 'hours' ? 8 : (kind === 'comprehensive' ? 10 : 0));") &&
  officialPrintCenter.includes("printableRoot.style.setProperty('padding','0 ' + pdfPageInsetMm + 'mm','important')") &&
  officialPrintCenter.includes("var margin = kind === 'matrix' ? [4.5,0,4.5,0] :") &&
  officialPrintCenter.includes("(kind === 'hours' ? [8,0,8,0] :") &&
  officialPrintCenter.includes("engineHorizontalMarginsMm:Array.isArray(options.margin)") &&
  officialPrintCenter.includes("strategy:'full-a4-container-with-original-inset-inside-root'"),
  'Landscape matrix and hours PDFs must keep their original page insets inside the full A4 render root instead of cropping the outer columns.');
assert.match(officialPrintCenter, /link\.download = officialPdfFilename\(kind,dates\)/,
  'Official PDF output must use a deterministic report filename and an actual download link.');
assert.doesNotMatch(officialPrintCenter, /\.print\(\)/,
  'Official print and preview actions must not delegate PDF creation to native window.print().');

assert.ok(officialPrintCenter.includes("var pdfEngineUrl = new URL('./assets/vendor/html2pdf.bundle.min.js?v=20261225-local-pdf-1'") &&
  officialPrintCenter.includes("engine = popup && popup.html2pdf") &&
  officialPrintCenter.includes("sameDocument:printableRoot.ownerDocument === doc") &&
  officialPrintCenter.includes("engine().set(options).from(printableRoot).outputPdf('blob')") &&
  !officialPrintCenter.includes("function writePdfFrameFallback()") &&
  !officialPrintCenter.includes("left:-12000px"),
  'Official PDF rendering must run the local engine against the visible standalone preview document, not a hidden iframe');
const specialCommitteeScriptHref = './exam-command-special-committee.js?v=20261229-general-admin-exception-1';
assert.equal((html.match(/<link[^>]+exam-command\.css[^>]*>/g) || []).length, 1,
  'Exam Control must load exactly one external stylesheet');
assert.match(html, /function recomputeDerivedState\(options = \{\}\)[\s\S]*?skipRecommendationOptimization: options\.skipReleaseOptimization === true/,
  'Derived-state hydration must support a lightweight startup path');
assert.match(cloud, /recomputeDerivedState\(\{ skipReleaseOptimization: true \}\)/,
  'Initial cloud boot must skip the expensive correction-release coverage search');
assert.match(rules, /return stageId === 'grade9' \|\| stageId === 'تاسع' \? 1 : 2/,
  'Grade 9 must default to one monitor while other stages retain two unless an explicit date policy overrides it');
assert.ok(distributionManager.includes('class="edm-vacancy-panel"') &&
  distributionManager.includes('data-edm-vacancy-open="true"') &&
  distributionManager.includes('showDate(vacancyOpen.dataset.edmVacancyDate)') &&
  distributionManager.includes('select[data-edm-slot="inv2"]'),
  'Vacant-seat alerts must show committee navigation details and focus the manual second-seat selector');
assert.ok(css.includes('.edm-vacancy-row') && css.includes('@media(max-width:640px)'),
  'Vacancy navigation must remain usable on narrow mobile screens');
assert.ok(distributionManager.includes('function hasTeacherDayException') &&
  distributionManager.includes('ConstraintValidator.isExcused') &&
  distributionManager.includes('function hasTeacherCorrectionRelease') &&
  distributionManager.includes("reserveIdsOtherPeriods.has(id) ? 'محفوظ في الاحتياط بفترة أخرى من اليوم'") &&
  distributionManager.includes("hasTeacherDayException(source, keyDate) ? 'لديه استثناء أو إعفاء في هذا اليوم'") &&
  distributionManager.includes('const isPriority = isExpat || isSubjectTeacher') &&
  distributionManager.includes('const hardUnavailableReason =') &&
  distributionManager.includes('const dutyConflictReason =') &&
  distributionManager.includes('const isEligible = !hardUnavailableReason && (!dutyConflictReason || isPriority)') &&
  distributionManager.includes('.filter(person => person.isEligible || (person.isPriority && !person.isHardUnavailable) || person.isSelected)'),
  'Reserve priority may bypass same-day task conflicts only; personal exceptions, correction release and Grade 12 availability remain hard exclusions.');
assert.ok(distributionManager.includes('if (hasTeacherDayException(teacher, keyDate))') &&
  distributionManager.includes('hasTeacherCorrectionRelease(teacher, keyDate, releaseMap)'),
  'Floor-monitor save must revalidate exception and correction-release eligibility.');
assert.ok(floorMonitorManager.includes('data-fm-teacher-choice') &&
  floorMonitorManager.includes('fm-check-columns') &&
  floorMonitorManager.includes('fm-candidate-group') &&
  floorMonitorManager.includes('data-teacher-name') &&
  floorMonitorManager.includes("person.subject || '').trim()") &&
  floorMonitorManager.includes("person.nat || '').trim()") &&
  reserveManager.includes('erm-check-columns'),
  'Floor-monitor suggestions must use the same multi-select checklist pattern as reserve, showing the actual teacher name, specialty and nationality.');
assert.ok(reserveManager.includes('id="erm-manual-names"') &&
  floorMonitorManager.includes('data-fm-manual-names') &&
  floorMonitorManager.includes('parseManualNames'),
  'Manual batch name entry must remain available in both managers.');
assert.ok(distributionManager.includes('!reserveDutyIds.has(teacher.id)') &&
  distributionManager.includes('!hasTeacherDayException(source, keyDate)'),
  'Floor-monitor candidates must exclude reserve duties and date exceptions.');
assert.ok(floorMonitorManager.includes('id="fm-date"') &&
  floorMonitorManager.includes('id="fm-period"') &&
  floorMonitorManager.includes('الأسماء المحفوظة سابقاً'),
  'Floor-monitor manager must provide day and period selectors and preserve saved rows and manual entries.');
assert.ok(distributionManager.includes('getRequiredMonitorCount({ stageId, date })'),
  'Per-date and pre-distribution controls must use the same effective seat-count policy');
const seatPolicySource = rules.match(/function getRequiredMonitorCount\(committee\) \{[\s\S]*?\n\}/);
assert.ok(seatPolicySource, 'The shared seat-count policy function must remain available');
const seatPolicySandbox = {
  state: { monitorCountByStageDate: {}, monitorNationalityByStageDate: {} },
  getMonitorSeatPolicyKey(stageId, date) { return String(stageId || '') + '|' + String(date || ''); }
};
vm.runInNewContext(seatPolicySource[0] + '\nthis.getRequiredMonitorCount = getRequiredMonitorCount;', seatPolicySandbox);
assert.equal(seatPolicySandbox.getRequiredMonitorCount({ stageId: 'grade9', date: '2026/12/24' }), 1,
  'Grade 9 must allocate one seat by default when no per-date override is saved');
assert.equal(seatPolicySandbox.getRequiredMonitorCount({ stageId: 'grade10', date: '2026/12/24' }), 2,
  'Grade 10 must retain the two-seat default');
const nationalityPolicySource = rules.match(/function getRequiredMonitorNationality\(committee\) \{[\s\S]*?\n\}/);
assert.ok(nationalityPolicySource, 'The shared one-monitor nationality policy must remain available');
vm.runInNewContext(nationalityPolicySource[0] + '\nthis.getRequiredMonitorNationality = getRequiredMonitorNationality;', seatPolicySandbox);
assert.equal(seatPolicySandbox.getRequiredMonitorNationality({ stageId: 'grade9', date: '2026/12/24' }), 'عماني',
  'Grade 9 must default its single monitor to Omani');
assert.equal(seatPolicySandbox.getRequiredMonitorNationality({ stageId: 'grade10', date: '2026/12/24' }), '',
  'Other stages must not inherit Grade 9 nationality defaults');
seatPolicySandbox.state.monitorNationalityByStageDate['grade9|2026/12/24'] = 'وافد';
assert.equal(seatPolicySandbox.getRequiredMonitorNationality({ stageId: 'grade9', date: '2026/12/24' }), 'وافد',
  'An explicit per-date nationality override must remain authoritative');
seatPolicySandbox.state.monitorCountByStageDate['grade9|2026/12/24'] = 2;
assert.equal(seatPolicySandbox.getRequiredMonitorCount({ stageId: 'grade9', date: '2026/12/24' }), 2,
  'An explicit per-date two-monitor override must remain supported');
assert.match(allocation, /const committees = baseCommittees\.map\(c => \(\{ \.\.\.c, inv1: null, inv2: null \}\)\)/,
  'Every fresh allocation strategy must clear prior automatic invigilators before allocating again');
assert.ok(html.includes('CommitteeAllocator.allocateAsync(committees, allTeachers, releaseMap, state.sharedMonitoringGroups || [])'),
  'The proposal must allocate from fresh schedule committees, current teacher roster and optional shared-monitor groups');
assert.ok(html.includes('sharedMonitoringGroups: state.sharedMonitoringGroups') &&
  html.includes('sharedMonitoringGroups: (state.sharedMonitoringGroups || [])') &&
  html.includes('id="edm-shared-group-add"') &&
  html.includes('id="edm-shared-monitor-groups"'),
  'Shared monitoring groups must be persisted, fingerprinted and available in the manager UI');
assert.ok(managementView.includes('window.ExamSpecialCommittee?.render?.()') &&
  specialCommittee.includes('directory().map(teacher =>'),
  'Every teacher-directory refresh must immediately refresh the saved special-committee teacher selectors');
assert.ok(specialCommittee.includes("function planSignaturePreviewChanges") &&
  specialCommittee.includes("function stageSignaturePreviewChanges") &&
  specialCommittee.includes("validationIssue(teacher,change.event,change.slot,plannedRecords,null,change.adminOverride)") &&
  specialCommittee.includes("if (adminOverride === true) return ''") &&
  html.includes("specialManager.planSignaturePreviewChanges") &&
  html.includes("specialManager.stageSignaturePreviewChanges"),
  'Special-committee signature edits must pass the independent duty validator and may bypass its operational rules only through the explicit per-teacher General Admin approval marker inside the shared official transaction');
assert.ok(specialCommittee.includes("typeof expectedBaseSignature !== 'string' || !expectedBaseSignature") &&
  specialCommittee.includes("plan.baseSignature !== expectedBaseSignature"),
  'Special-committee staging must require the same non-empty baseline signature produced by the immediately validated plan');
assert.ok(specialCommittee.includes("Number(after.requiredMonitorCount) !== Number(current.monitorCount)") &&
  specialCommittee.includes("يمكن اعتماد تغيير أسماء مراقبي اللجنة الخاصة فقط"),
  'Official signature approval must reject special committee seat-count and structural edits that are not part of the supported transaction');
assert.ok(html.includes("assignments:cloneExamSnapshot(") &&
  html.includes("examOfficialStateIdentity?.assignments ?? officialAssignments") &&
  html.includes("examOfficialStateIdentity?.specialCommittee") &&
  html.includes("activeEditWorkspace.independentLedgers=cloneExamIndependentLedgers(previous.independentLedgers)") &&
  html.includes("state.specialCommittee=cloneExamSnapshot(previous.specialCommittee)") &&
  html.includes("setLiveExamIndependentLedgers(previous.independentLedgers)") &&
  html.includes("captureExamOfficialStateIdentity();"),
  'A failed local approval checkpoint must restore the hydrated official committee assignments, special committee and independent reserve/floor ledgers together');
assert.ok(html.includes("const specialCommitteeChanged = canonicalExamJson(state.specialCommittee || null)") &&
  html.includes("اعتماد تعديلات اللجنة الخاصة من كشف التوقيع") &&
  html.includes("تعديلات مقاعد اللجنة الخاصة"),
  'The official audit must identify special-committee seat edits instead of mislabeling them as an unchanged supporting-ledger update');
assert.ok(html.includes("if (ledgerPlan.changed) setLiveExamIndependentLedgers(ledgerPlan.ledgers)") &&
  html.includes("finally {") &&
  html.includes("setLiveExamIndependentLedgers(liveIndependentLedgersBeforePlan)") &&
  html.indexOf("const ledgerPlan = collectDailySignatureIndependentLedgerEdits(") <
    html.indexOf("specialManager.planSignaturePreviewChanges("),
  'Special-committee eligibility must be evaluated against the proposed reserve/floor ledgers together, while restoring live data before staging');
const arabicHarakatNormalizer = String.raw`.replace(/[\u064B-\u065F\u0670\u0640]/g, '')`;
const whitespaceNormalizer = String.raw`.replace(/\s+/g, ' ')`;
assert.ok(html.includes(arabicHarakatNormalizer) && html.includes(whitespaceNormalizer),
  'Arabic subject normalization must remove harakat and collapse whitespace before floor-monitor eligibility matching');
assert.ok(officialPrintCenter.includes("sourceSpecialUid:special ? val(record.uid) : ''") &&
  officialPrintCenter.includes("signatureDraftSyncSpecialCopies") &&
  officialPrintCenter.includes("specialStartMin") &&
  officialPrintCenter.includes("specialStageIds"),
  'Daily signature rows must retain stable special-duty identity and keep duplicated scope projections in sync');
assert.ok(specialCommittee.includes("function hasRegularDutyConflict") &&
  specialCommittee.includes("function hasFloorDutyConflict") &&
  specialCommittee.includes("function hasSpecialDutyConflict") &&
  specialCommittee.includes("dutyIntervalsOverlap(event, record)") &&
  specialCommittee.includes("interval.startMin >= last.endMin") &&
  specialCommittee.includes("periodId: 'special-session'") &&
  specialCommittee.includes("const teacherId = String(teacher.id || '')") &&
  specialCommittee.includes("if (hasFloorDutyConflict(teacherId, event))") &&
  specialCommittee.includes("actualMinutes / 60") &&
  officialPrintCenter.includes("var lastRelevant = scheduled.filter") &&
  officialPrintCenter.includes("getExamPeriodId(lastRelevant)") &&
  specialCommittee.includes("date.replaceAll('/', '')"),
  'The special committee must split non-overlapping sessions, block real interval conflicts and preserve actual workload reporting');
assert.ok(html.includes('state.specialCommitteeTeacherStats = window.ExamSpecialCommittee?.augmentTeacherStats') &&
  !html.includes('state.teacherStats = window.ExamSpecialCommittee.augmentTeacherStats'),
  'Special committee hours must be kept out of the operational teacher-stat ledger used by ordinary allocation and fairness');
assert.ok(html.includes('id="edm-special-committee-panel"') &&
  html.includes('specialCommittee: state.specialCommittee') &&
  html.includes('specialCommittee: { enabled: false, monitorCount: 1') &&
  specialCommittee.includes('monitorCount === 2 ? 2 : 1') &&
  specialCommittee.includes('examCloudAccess?.isGeneralAdmin === true') &&
  specialCommittee.includes('function buildEvents(stageIds)') &&
  specialCommittee.includes('function buildProposal()') &&
  specialCommittee.includes('function augmentTeacherStats(stats, options = {})') &&
  specialCommittee.includes('function getPrintRecords(options)') &&
  specialCommittee.includes('function hasTeacherDutyOnDate(teacherId, date, candidateDuty = null)') &&
  rules.includes('function isTeacherAssignedToSpecialCommitteeOnDate(teacherId, date, committee = null)') &&
  rules.includes('!isTeacherAssignedToSpecialCommitteeOnDate(teacher.id, date, committee)'),
  'The special committee must have an isolated schedule, one/two monitor setting, General Admin controls, proposal engine and workload projection');
assert.ok(officialPrintCenter.includes('specialCommitteeRecordsForScope') &&
  officialPrintCenter.includes('function specialCommitteeRecords(dateFilter)') &&
  officialPrintCenter.includes('function specialRows') === false &&
  officialPrintCenter.includes('specialCommittee:true') &&
  officialPrintCenter.includes('اللجنة الخاصة') &&
  officialPrintCenter.includes('specialCommitteeRecords().map'),
  'The official print center must include special committee entries in signature, comprehensive, workload, matrix and WhatsApp projections');
assert.ok(distributionManager.includes('function renderSharedMonitoringGroups()') &&
  distributionManager.includes('data-edm-shared-teacher-id') &&
  distributionManager.includes('data-edm-shared-group-remove') &&
  distributionManager.includes('StorageManager.save()'),
  'Shared monitoring groups must support member selection, deletion and durable autosave');
assert.ok(allocation.includes('sharedGroupMismatchForTeacher') &&
  allocation.includes('sharedGroupAlignmentDeltaForExchange') &&
  allocation.includes('bestSharedGroupDelta') &&
  allocation.includes('Shared transport groups are an advisory tie-break only'),
  'Shared groups must remain a soft allocation preference that can only break fairness ties');
assert.match(allocation, /const strictSharedGroupReplacementIsSafe = \(currentId, replacementId, committee\) =>[\s\S]*?sharedGroupAlignmentDeltaForExchange\([\s\S]*?true\)[\s\S]*?<= 0/,
  'Every replacement must preserve or improve strict shared-group alignment before changing a seat');
assert.match(allocation, /if \(!strictSharedGroupReplacementIsSafe\(current\.id, candidate\.id, c\)\) continue;/,
  'Roster coverage must not remove a strict-core teacher when the replacement breaks group alignment');
assert.match(allocation, /if \(!candidateStats \|\| !strictSharedGroupReplacementIsSafe\(current\.id, candidate\.id, c\)\) return false;/,
  'Nationality repair must preserve strict shared-group alignment');
assert.match(allocation, /freeAfterSameDayRule: staticEligible\.filter\(t =>[\s\S]*?String\(t\.id\) !== String\(excludeId\) && !hasSameDay/,
  'Second-seat diagnostics must not subtract the first monitor twice');
assert.match(allocation, /blockedByStrictSharedGroup:/,
  'Vacancy diagnostics must expose strict shared-group eligibility blockers');
assert.ok(allocation.includes('teacherPatterns') &&
  allocation.includes('capacityByDatePeriod') &&
  allocation.includes('pinnedAssignments') &&
  allocation.includes('eligibleFreeSeatsByTeacher') &&
  allocation.includes('const relevantDates = new Set(teacherPatterns.flatMap') &&
  allocation.includes('.filter(committee => relevantDates.has(String(committee.date || \'\')))'),
  'Strict shared-group failures must report each core member pattern, pinned seats, actual eligible capacity and alternative periods on affected dates');
assert.ok(html.includes('allocationResult.diagnostics?.sharedGroupAlignmentViolations'),
  'The distribution UI must surface strict shared-group diagnostic details');
assert.match(html, /failedStrategies: failures/);
assert.ok(css.includes('.edm-shared-teacher-list') && css.includes('@media(max-width:680px)'),
  'Shared group member checklists must adapt to narrow mobile screens');
assert.match(rules, /const mayOptimizeRecommendations = false;/,
  'Correction-release dates must remain explicit General Admin decisions; the engine must not optimize them');

assert.ok(html.indexOf('id="exam-boot-return-link"') < html.indexOf('id="exam-viewer-root"'),
  'The school return link must remain outside the inert exam viewer while booting');
assert.ok(html.includes('href="' + stylesheetHref + '"'),
  'Exam Control must use the versioned same-origin stylesheet URL');
assert.equal((html.match(/<script[^>]+exam-command-core\.js[^>]*>/g) || []).length, 1,
  'Exam Control must load exactly one standalone core script');
assert.ok(html.includes('src="' + coreScriptHref + '"'),
  'Exam Control must load the versioned same-origin core script');
assert.equal(html.split(dateUtilsScriptHref).length - 1, 1,
  'Exam Control must load exactly one standalone date/time utilities module');
assert.ok(html.includes('src="' + dateUtilsScriptHref + '"'),
  'Exam Control must load the versioned date/time utilities script');
assert.ok(html.indexOf(coreScriptHref) < html.indexOf(dateUtilsScriptHref) && html.indexOf(dateUtilsScriptHref) < html.indexOf(rulesScriptHref),
  'Date/time utilities must load after core and before teacher rules and the main application');
assert.ok(html.includes("const coreRecommendationByKey = new Map") &&
  html.includes("recommendedReleaseOffset: recommendation.recommendedReleaseOffset") &&
  html.includes("recommendationWarning: recommendation.recommendationWarning"),
  "Core 9–11 release recommendations must reach the visible full-school release table without replacing saved release decisions");
for (const helper of ['commandTimelineDateKey','commandTimelineTodayKey','commandTimelineDateLabel','commandTimelineTimeMinutes','scheduleDateDay','scheduleTimeMinutes','omanDateInputValue','dateInputToKey', 'formatExamCloudLastSync']) {
  assert.ok(dateUtils.includes('function ' + helper + '('), 'Date/time utilities must retain ' + helper);
  assert.doesNotMatch(html, new RegExp('function\\s+' + helper + '\\s*\\('), 'Date/time helper must not be duplicated in HTML: ' + helper);
}
assert.ok(!html.includes('function formatExamCloudLastSync('),
  'Cloud sync timestamp formatting must not be duplicated in the main HTML');
assert.ok(cloud.includes('function getExamCloudLastSyncedAt(') && cloud.includes('function markExamCloudSyncSuccess('),
  'Cloud sync timestamp storage read/write must remain in the standalone cloud/session module');
assert.ok(!html.includes('function getExamCloudLastSyncedAt(') && !html.includes('function markExamCloudSyncSuccess('),
  'Cloud sync timestamp storage functions must not be duplicated in the main HTML');
assert.ok(!dateUtils.includes('localStorage') && !dateUtils.includes('EXAM_CONTROL_LAST_SYNC_KEY'),
  'Date formatting must not move cloud sync storage access into the utility module');
assert.ok(core.includes('function getG11SubjectKeys('),
  'Core must retain the canonical Grade 11 subject-key mapper used by committee rules');
assert.ok(!html.includes('function getG11SubjectKeys('),
  'The Grade 11 subject-key helper must not be duplicated in the main HTML');
assert.ok(rules.includes('getG11SubjectKeys('),
  'Teacher/committee rules must retain access to the canonical Grade 11 subject-key mapper');
assert.ok(!dateUtils.includes('state.') && !dateUtils.includes('StorageManager') && !dateUtils.includes('requireExamManageAccess'),
  'Date/time utilities must remain independent of application state, storage and authorization');
assert.ok(core.includes("{ id: 'grade12', label: 'ثاني عشر', sections: 0") && core.includes('EXAMS_G12'),
  'Grade 12 must be a first-class stage with no fabricated classes or exam records');
assert.ok(managementView.includes('state.examStages.slice().sort') && managementView.includes('data-stage-sections=') && managementView.includes('data-update-stage=') && managementView.includes('fixedStageLabel') && managementView.includes('readonly aria-readonly="true"'),
  'All stages, including Grade 12, must use the same visible schedule settings editor');
assert.ok(dashboard.includes("'grade12'") && dashboard.includes('home-badge-g12'),
  'The main dashboard must surface Grade 12 as a built-in stage, not a duplicate custom stage');
assert.ok(css.includes('body.theme-light #tab-home button.stage-card[data-stage="grade12"] h3') &&
  css.includes('-webkit-text-fill-color:#1D4ED8!important'),
  'Grade 12 blue heading must override the general light-theme heading color and text fill');
assert.ok(viewer.includes('ev-sum-g12') && viewer.includes('grade12'),
  'The committee viewer must include Grade 12 in its stage summary and filters');
assert.ok(reports.includes("'ثاني عشر': 'الصف الثاني عشر'"),
  'The official print center must label Grade 12 reports correctly');
assert.ok(html.includes('data-open-stage="grade12"') && html.includes('data-view-grade="grade12"') && html.includes('ev-sum-g12'),
  'Grade 12 must be reachable from the home view and committee viewer');
assert.ok(html.includes("stage.id !== 'grade12' && !stage.committeeNumbers.length") && html.includes("id === 'grade12' ? 0 : 1"),
  'Legacy v6 hydration must preserve the existing schedule while adding an unconfigured Grade 12 stage');
assert.ok(rules.includes('const stages = Array.isArray(state.examStages)') &&
  rules.includes("if (!['grade11','grade12'].includes(stage.id))") &&
  rules.includes('const mode = getStageScheduleMode(ex, stage)') &&
  rules.includes('getStageClassSetting(ex, num, true)'),
  'Grades 11 and 12 must use the same shared all/varied committee construction path');
assert.ok(managementView.includes('data-stage-all-classes') &&
  managementView.includes('data-g11-class-start') &&
  managementView.includes('data-g11-class-end') &&
  managementView.includes('data-g11-class-period') &&
  managementView.includes("['grade11','grade12'].includes(selectedStage?.id)"),
  'Both Grades 11 and 12 must expose shared all/varied per-class schedule settings'); 
assert.ok(distributionManager.includes('state.examStages') && managementView.includes('state.teachers.omani') && managementView.includes('state.teachers.expat'),
  'Grade 12 must reuse the existing shared teacher directory and workload pipeline');
assert.ok(dashboard.includes('function renderCommandTimeline('),
  'Timeline rendering must remain in the dashboard module');
assert.ok(reports.includes('function getSelectedPrintDates('),
  'Report module must retain selected print-date range parsing');
assert.ok(!html.includes('function getSelectedPrintDates('),
  'Selected print-date parsing must not be duplicated in main HTML');
assert.ok(!/if \(selectedMode === 'range'\) \{[\s\S]{0,180}renderWhatsAppDailyControls\(\)/.test(officialPrintCenter),
  'Selecting a print date range must not rebuild WhatsApp report data as an unrelated side effect');
assert.ok(officialPrintCenter.includes('function withPrintDataSnapshot(callback)') &&
  officialPrintCenter.includes('return withPrintDataSnapshot(function () { return previewOfficialFromSnapshot(kind); });') &&
  officialPrintCenter.includes('return withPrintDataSnapshot(function () { return printOfficialFromSnapshot(kind); });'),
  'Preview and print actions must share one active-committee snapshot for the entire report build');
assert.ok(officialPrintCenter.includes("function previewOfficialFromSnapshot(kind)") &&
  officialPrintCenter.includes("return previewOfficialPopupFromSnapshot(kind);") &&
  officialPrintCenter.includes("function printOfficialFromSnapshot(kind, snapshotDates, snapshotHtml)") &&
  officialPrintCenter.includes("return downloadOfficialPdfFromSnapshot(kind, null, snapshotDates, snapshotHtml);") &&
  officialPrintCenter.includes("previewOfficialPopupFromSnapshot(kind,dates,snapshotHtml,true)") &&
  officialPrintCenter.includes("function startPopupPdfDownload(autoClose, lockAlreadyHeld)") &&
  officialPrintCenter.includes("startPopupPdfDownload(false,false)") &&
  officialPrintCenter.includes("if (autoDownload) startPopupPdfDownload(true,true)") &&
  !officialPrintCenter.includes("function previewOfficialOverlayFromSnapshot(") &&
  !officialPrintCenter.includes("window.print("),
  'Official previews and print actions must use the same standalone popup and create a content-verified PDF without native print');
assert.ok(!officialPrintCenter.includes('لا تفريغ') && !officialPrintCenter.includes('لم يعتمد المدير القرار بعد'),
  'Correction-release printout must use a neutral dash instead of pending/no-release wording');
assert.ok(officialPrintCenter.includes("releaseModel(dateFilter).filter(function(row) {") &&
  officialPrintCenter.includes("return row.status === 'release' && dateParts(row.releaseDate);"),
  'Correction-release printout must include only administrator-approved materials with a valid correction date');
assert.ok(officialPrintCenter.includes("if (kind === 'release') return releaseHtml(dates);") &&
  officialPrintCenter.includes("var html = typeof snapshotHtml === 'string' && snapshotHtml.trim()") &&
  officialPrintCenter.includes("snapshotHtml : signatureDraft ? signatureDraftHtml(signatureDraft.sheets) : officialReportHtmlForKind(kind, dates);"),
  'The seventh correction-release document must flow through the shared report builder for preview and PDF download');
assert.ok(!html.includes('function executePrintForSelectedDates(') &&
  !html.includes('function shareMonitorListToWhatsApp(') &&
  officialPrintCenter.includes('function printOfficial('),
  'Legacy print-center execution and WhatsApp routes must be absent; official print execution must remain in the dedicated module');
assert.ok(html.indexOf(coreScriptHref) < html.indexOf(rulesScriptHref),
  'Core utility/config declarations must execute before the teacher-rules module');
assert.equal((html.match(/<script[^>]+exam-command-rules\.js[^>]*>/g) || []).length, 1,
  'Exam Control must load exactly one standalone teacher-rules module');
assert.ok(html.includes('src="' + rulesScriptHref + '"'),
  'Exam Control must load the versioned same-origin teacher-rules script');
assert.ok(html.indexOf(rulesScriptHref) < html.indexOf(viewerScriptHref),
  'Teacher parsing and constraint rules must load before the committee viewer');
assert.ok(html.indexOf(coreScriptHref) < html.indexOf(viewerScriptHref),
  'Core utility/config declarations must execute before the read-only viewer');
assert.equal((html.match(/<script[^>]+exam-command-viewer\.js[^>]*>/g) || []).length, 1,
  'Exam Control must load exactly one standalone read-only viewer script');
assert.ok(html.includes('src="' + viewerScriptHref + '"'),
  'Exam Control must load the versioned same-origin read-only viewer script');
assert.ok(html.indexOf(viewerScriptHref) < html.indexOf(reportsScriptHref),
  'Read-only viewer must load before the print/report engine');
assert.equal((html.match(/<script[^>]+exam-command-reports\.js[^>]*>/g) || []).length, 1,
  'Exam Control must load exactly one standalone print/report engine');
assert.ok(html.includes('src="' + reportsScriptHref + '"'),
  'Exam Control must load the versioned same-origin print/report engine');
assert.ok(html.indexOf(reportsScriptHref) < html.indexOf(allocationScriptHref),
  'Print/report engine must load before the allocation engine');
assert.equal((html.match(/<script[^>]+exam-command-allocation\.js[^>]*>/g) || []).length, 1,
  'Exam Control must load exactly one standalone allocation engine');
assert.ok(html.includes('src="' + allocationScriptHref + '"'),
  'Exam Control must load the versioned same-origin allocation engine');
assert.equal(html.split(fairnessScriptHref).length - 1, 1,
  'Exam Control must load exactly one standalone fairness metrics module');
assert.ok(html.includes('src="' + fairnessScriptHref + '"'),
  'Exam Control must load the versioned fairness metrics script');
assert.ok(html.indexOf(allocationScriptHref) < html.indexOf(fairnessScriptHref),
  'Fairness metrics must load after the allocation module');
assert.doesNotMatch(html, /function computeFairnessMetrics\(/,
  'Pure fairness metrics must not be duplicated in the inline HTML');
assert.match(fairness, /function computeFairnessMetrics\(/,
  'Fairness module must retain the pure fairness metrics function');
assert.match(html, /state\.fairnessMetrics = computeFairnessMetrics\([\s\S]*?state\.lastValidation\s*\);/,
  'Derived-state orchestration must continue to publish computed fairness metrics');
assert.ok(!fairness.includes('state.') && !fairness.includes('StorageManager') && !fairness.includes('requireExamManageAccess'),
  'Pure fairness module must not read or write application state, storage or authorization');
assert.equal(html.split(uiHelpersScriptHref).length - 1, 1,
  'Exam Control must load exactly one standalone UI feedback helper script');
assert.ok(html.includes('src="' + uiHelpersScriptHref + '"'),
  'Exam Control must load the versioned UI feedback helper script');
assert.ok(html.indexOf(allocationScriptHref) < html.indexOf(uiHelpersScriptHref),
  'Allocation must load before the independent UI feedback helpers');
assert.equal(html.split(dashboardScriptHref).length - 1, 1,
  'Exam Control must load exactly one standalone dashboard renderer module');
assert.ok(html.includes('src="' + dashboardScriptHref + '"'),
  'Exam Control must load the versioned dashboard renderer script');
assert.equal(html.split(resultsViewScriptHref).length - 1, 1,
  'Exam Control must load exactly one standalone results view module');
assert.ok(html.includes('src="' + resultsViewScriptHref + '"'),
  'Exam Control must load the versioned results view script');
assert.equal(html.split(managementViewScriptHref).length - 1, 1,
  'Exam Control must load exactly one standalone management view module');
assert.ok(html.includes('src="' + managementViewScriptHref + '"'),
  'Exam Control must load the versioned management view script');
assert.ok(html.indexOf(resultsViewScriptHref) < html.indexOf(managementViewScriptHref) && // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  html.indexOf(managementViewScriptHref) < html.indexOf(dialogViewsScriptHref) && // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  html.indexOf(dialogViewsScriptHref) < html.lastIndexOf('<script>'), // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  'Dialog view renderers must load after management views and before inline orchestration');
assert.equal(html.split(dialogViewsScriptHref).length - 1, 1,
  'Exam Control must load exactly one standalone dialog view module');
assert.ok(html.includes('src="' + dialogViewsScriptHref + '"'),
  'Exam Control must load the versioned dialog view script');
assert.equal(html.split(cloudScriptHref).length - 1, 1,
  'Exam Control must load exactly one standalone cloud/session module');
assert.ok(html.includes('src="' + cloudScriptHref + '"'),
  'Exam Control must load the versioned cloud/session module');
assert.ok(html.indexOf(dialogViewsScriptHref) < html.indexOf(cloudScriptHref) && // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  html.indexOf(cloudScriptHref) < html.indexOf(printGatesScriptHref) && // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  html.indexOf(printGatesScriptHref) < html.lastIndexOf('<script>'), // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  'Print gate calculator must load after cloud/view modules and before the main application orchestrator');
assert.equal(html.split(printGatesScriptHref).length - 1, 1,
  'Exam Control must load exactly one standalone print gate calculator');
assert.ok(html.includes('src="' + printGatesScriptHref + '"'),
  'Exam Control must load the versioned print gate calculator');
assert.equal(html.split(distributionManagerScriptHref).length - 1, 1,
  'Exam Control must load exactly one dedicated distribution manager');
assert.doesNotMatch(rules, /workingDayOffset\s*>=\s*3|ثلاثة أيام عمل كاملة|three complete working days/,
  'Manual correction releases must not impose the removed three-full-working-day delay.');
assert.match(rules, /workingDayOffset\s*>=\s*0/,
  'Manual correction releases must allow the first working day after the exam.');
assert.match(distributionManager, /releaseOffset < 0/,
  'Both manager save actions must allow the first working day after the exam.');
assert.doesNotMatch(distributionManager, /releaseOffset < 3|ثلاثة أيام عمل كاملة/,
  'The release manager must not reintroduce the removed three-day rule.');
assert.ok(html.includes('src="' + movementEngineScriptHref + '"') &&
  html.indexOf(movementEngineScriptHref) < html.indexOf(interactiveEditorScriptHref),
  'The movement command compiler must load before the interactive editor adapter');
assert.ok(movementEngineScriptHref && movementEngine.includes('function buildCommand(type, options, rows, expectedVersion)'),
  'The isolated movement command compiler must expose its versioned command builder');
assert.ok(html.includes('src="' + interactiveEditorScriptHref + '"'),
  'Exam Control must load the versioned interactive distribution editor');
assert.ok(sw.includes("'" + interactiveEditorScriptHref + "'") &&
  sw.includes("'" + officialPrintCenterScriptHref + "'"),
  'The Service Worker must precache the exact versioned editor and print assets loaded by Exam Control');
assert.match(sw, /const CACHE_NAME = ['"]abudujana-app-v\d+['"]/,
  'The app-shell cache must use a versioned identifier.');
assert.ok(html.includes('لجنتين أو أكثر في اليوم نفسه') &&
  html.includes('التوزيع الجديد لا يسمح بهذا الاستثناء'),
  'The settings copy must explain that multiple same-day committees are a non-overlapping edit-only exception.');
assert.ok(html.includes('id="btn-excuse-start-edit"') &&
  html.includes('function updateTeacherExceptionWorkspaceGuidance()') &&
  html.includes("window.ExamDistributionWorkspace?.begin?.('edit')"),
  'The exception modal must offer a safe edit workspace entry from the read-only state');
assert.ok(html.includes('async function saveTeacherExcuseChanges()') &&
  html.includes('const cloudResult = await flushExamCloudSave()') &&
  html.includes('لم يتأكد حفظ الاستثناء سحابياً') &&
  html.includes('حفظ واعتماد التعديلات الرسمية'),
  'Teacher exception saves must confirm cloud persistence and distinguish draft save from official approval');
assert.match(interactiveEditor, /function candidateIssue\([\s\S]*?sameDayRows\.length[\s\S]*?let furthestEnd=-Infinity,hasOverlap=false;[\s\S]*?if\(item\.start<furthestEnd\)hasOverlap=true;[\s\S]*?furthestEnd=Math\.max\(furthestEnd,item\.end\)/,
  'Manual edit must reject overlapping same-day committee intervals, including nested intervals that do not overlap the immediately preceding interval.');
const sameDayOverrideRefreshStart = interactiveEditor.indexOf('function refreshManualSameDayOverrides(');
const sameDayOverrideRefreshEnd = interactiveEditor.indexOf(
  '\n  function markNationalityException(', sameDayOverrideRefreshStart + 1
);
const sameDayOverrideRefresh = interactiveEditor.slice(
  sameDayOverrideRefreshStart,
  sameDayOverrideRefreshEnd > sameDayOverrideRefreshStart
    ? sameDayOverrideRefreshEnd
    : interactiveEditor.length
);
assert.ok(sameDayOverrideRefreshStart >= 0 && sameDayOverrideRefreshEnd > sameDayOverrideRefreshStart,
  'Same-day override refresh must remain independently testable.');
assert.ok(sameDayOverrideRefresh.includes('affectedIds.has(id)'),
  'Scoped refresh must still validate only teachers affected by a move.');
assert.ok(sameDayOverrideRefresh.includes("if(authorizedRows&&!authorizedRows.has(String(row.uid||'')))return;"),
  'A seat movement must not rewrite same-day metadata outside its authorized rows.');
assert.ok(sameDayOverrideRefresh.includes('group.rows.length<2') &&
  sameDayOverrideRefresh.includes('if(item.start<furthestEnd)hasOverlap=true;') &&
  sameDayOverrideRefresh.includes('furthestEnd=Math.max(furthestEnd,item.end);'),
  'Same-day refresh must preserve interval and nested-overlap validation.');
assert.ok(sameDayOverrideRefresh.includes("const outside=group.rows.filter(item=>!authorizedRows.has(String(item.uid||'')));") &&
  sameDayOverrideRefresh.includes('outside.some(item=>!Array.isArray(item.manualSameDayAssignmentOverrideTeacherIds)||') &&
  sameDayOverrideRefresh.includes('.includes(group.id)))return false;'),
  'Scoped movement must reject inconsistent outside markers instead of repairing another row.');
assert.ok(sameDayOverrideRefresh.includes("group.rows.filter(item=>!authorizedRows||authorizedRows.has(String(item.uid||'')))") &&
  sameDayOverrideRefresh.includes('item.manualSameDayAssignmentOverrideTeacherIds.push(group.id)'),
  'Only authorized committee rows may receive new same-day override metadata.');
assert.match(interactiveEditor, /function crossDayEligibleSeats\([\s\S]*?function showCrossDayTargetPicker\([\s\S]*?function moveMatrixCardAcrossDays\(/,
  'The teacher-day matrix must support cross-date moves by selecting an eligible committee seat on the destination day.');
assert.match(interactiveEditor, /hasTemporaryHeldTeachers:\(\)=>temporaryHoldIds\.size>0[\s\S]*?getTemporaryHeldTeacherCount:\(\)=>temporaryHoldIds\.size/,
  'The interactive editor must expose temporary teacher holds so all approval entry points can block them.');
assert.ok(html.includes('hasTemporaryHeldTeachers?.() === true') &&
  distributionManager.includes('hasTemporaryHeldTeachers?.() === true'),
  'Official-edit and new-proposal approval paths must both block when temporary teacher holds remain.');
assert.ok(browserTests.includes('committee-seat movement engine moves a real seat across dates and stages'),
  'A browser regression must cover a guarded seat move across dates and stages using an explicit destination for the displaced teacher.');
assert.ok(browserTests.includes('teacher-day matrix drag and drop moves an occupied committee seat into temporary hold'),
  'A browser regression must cover native drag-and-drop from a committee seat into temporary hold.');
assert.match(interactiveEditor, /async function saveAndApprove\(\)[\s\S]*?if\(hasUnsavedChanges\)[\s\S]*?await saveDraft\(\)[\s\S]*?await api\.approve\(\)/,
  'The unified editor action must save changed drafts successfully before invoking the official approval API.');
assert.match(interactiveEditor, /data-editor-save-approve[\s\S]*?حفظ واعتماد التوزيع بالكامل/,
  'The interactive official-edit toolbar must expose one explicit full save-and-approve control.');
assert.ok(interactiveEditor.includes('temporaryHoldIds.size||stagedSeatKeys.size') &&
  interactiveEditor.includes('EXAM_COMMITTEES_VIEWER_MODE===true'),
  'The unified approval control must retain administrator authorization and reject any non-empty temporary storage pool.');
assert.ok(browserTests.includes('[data-editor-save-approve]') &&
  browserTests.includes('officialSnapshot.assignments'),
  'A browser regression must click the unified control and verify that its approved result reaches the official snapshot.');

assert.ok(interactiveEditor.includes("tasks.length?tasks.join(''):'<div class=\"matrix-empty\"") &&
  interactiveEditor.includes("id+' .edm-ie-matrix .matrix-empty{min-height:42px;background:#fff"),
  'A teacher/day cell with no committee, correction, floor or special duty must remain completely white.');
assert.match(interactiveEditor, /getExamPeriodId\(item\)/,
  'The matrix must normalize floor-monitor period aliases when matching official exam periods.');
assert.match(html, /date: String\(c\.date \|\| ''\),[\s\S]*?startMin: Number\.isSafeInteger\(c\.startMin\) \? c\.startMin : null,[\s\S]*?endMin: Number\.isSafeInteger\(c\.endMin\) \? c\.endMin : null/,
  'Same-day edit approvals must persist the official committee date and safe integer time intervals.');
assert.match(html, /manualSameDayAssignmentOverrideTeacherIds:\s*Array\.isArray\(c\.manualSameDayAssignmentOverrideTeacherIds\)/,
  'StorageManager must serialize same-day manual edit exception markers on committee rows.');
assert.match(html, /manualSameDayAssignmentOverrideTeacherIds:\s*Array\.isArray\(s\?\.manualSameDayAssignmentOverrideTeacherIds\)/,
  'StorageManager must restore same-day manual edit exception markers from local or cloud workspace snapshots.');
assert.match(html, /item\.manualSameDayAssignmentOverrideTeacherIds == null[\s\S]*?new Set\(item\.manualSameDayAssignmentOverrideTeacherIds\)/,
  'The local recovery parser must validate same-day exception marker arrays before hydration.');
assert.ok(interactiveEditor.includes('function candidateIssue') &&
  interactiveEditor.includes('dashboardManualOverride') &&
  interactiveEditor.includes('data-editor-store') &&
  interactiveEditor.includes('data-editor-day') &&
  interactiveEditor.includes('ExamSpecialCommittee?.getActiveRecords') &&
  interactiveEditor.includes('available-special'),
  'The interactive editor must enforce assignment constraints, support Grade 9 manual exceptions, storage, paid duties and interval-aware special-committee availability');
assert.ok(['.edm-ie-kpis','.edm-ie-board','.edm-ie-day','.edm-ie-columns','.edm-ie-column','.edm-ie-committee','.edm-ie-seat','.edm-ie-person','.edm-ie-meta','.edm-ie-storage','.edm-ie-storage-list'].every(selector => interactiveEditor.includes("id+' " + selector)),
  'Every interactive board, KPI and storage component must have a matching scoped layout selector');
const interactiveFontSizes = [...interactiveEditor.matchAll(/font-size:(\d+(?:\.\d+)?)px/g)]
  .map(match => Number(match[1])).filter(size => size < 9);
assert.deepEqual(interactiveFontSizes, [],
  'Interactive committee names, workload details, dates and controls must remain at least 9px for readability');
assert.ok(interactiveEditor.includes("grid-template-columns:minmax(0,1fr)"),
  'Each committee must stack its two monitor seats vertically so names and teacher workload details remain readable');
assert.ok(interactiveEditor.includes("grid-template-columns:minmax(0,1fr) clamp(224px,17vw,240px)") &&
  interactiveEditor.includes("edm-ie-storage{position:static;top:auto;align-self:start;display:flex;flex-direction:column;width:100%;max-width:245px;height:auto;max-height:none;overflow:visible") &&
  interactiveEditor.includes("edm-ie-pools{max-height:58vh;min-height:120px;overflow-y:auto;overflow-x:hidden") &&
  interactiveEditor.includes("@media(max-width:1024px)") &&
  interactiveEditor.includes("@media(max-width:560px)"),
  'The storage tray must remain in normal page flow while long teacher pools scroll independently at desktop, tablet and phone widths.');
assert.ok(
  interactiveEditor.includes("#0F2A44") &&
  interactiveEditor.includes("#C59B27") &&
  interactiveEditor.includes("background:linear-gradient(112deg,#0B1F33 0%,#0F2A44 52%,#1E4976 100%)") &&
  interactiveEditor.includes("background:linear-gradient(130deg,#0B1F33,#1E4976)") &&
  interactiveEditor.includes("clamp(224px,17vw,240px)") &&
  interactiveEditor.includes("<strong>صندوق التخزين</strong>"),
  'The interactive editor must follow the supplied navy/gold reference with a floating side storage box and coherent desktop width.'
);
assert.ok(interactiveEditor.includes('previousStorageDay') && interactiveEditor.includes('storageDay=dateKey(row.date)'),
  'Moving a monitor to storage must focus the storage pool on the exact date that was released');
assert.ok(interactiveEditor.includes("event.target.closest('[data-editor-storage-drop]')") &&
  interactiveEditor.includes('sendToStorage(data.fromUid,data.fromSlot)') &&
  interactiveEditor.includes("document.addEventListener('drop',event=>") &&
  interactiveEditor.includes("event.stopImmediatePropagation()"),
  'Dragging a committee monitor into the storage pool must release that exact seat');
const heldPoolPolicy = interactiveEditor.split('const held=')[1]?.split('const stagedEntries')[0] || '';
assert.ok(heldPoolPolicy.includes('matches(item,false)') &&
  interactiveEditor.includes('const matches=(item,applyAvailabilityFilter=true)'),
  'Temporary-held teachers must stay visible and recoverable even when another same-day duty makes them busy.');
const floorApprovalGuard = html.split('function getFloorMonitorApprovalViolations')[1]
  ?.split('function getInteractiveAssignmentApprovalViolations')[0] || '';
const specialApprovalGuard = html.split('function getInteractiveAssignmentApprovalViolations')[1]
  ?.split('async function approveExamDistributionProposal')[0] || '';
const specialCandidatePolicy = interactiveEditor.split('function candidateIssue')[1]
  ?.split('function refreshManualSameDayOverrides')[0] || '';
assert.ok(specialCandidatePolicy.includes('if(specialDuty(teacher,target))') &&
  specialCandidatePolicy.includes("return 'يتعارض توقيت اللجنة مع جلسة اللجنة الخاصة؛ اختر جلسة غير متداخلة.';") &&
  specialApprovalGuard.includes('window.ExamSpecialCommittee?.hasTeacherDutyOnDate?.(') &&
  floorApprovalGuard.includes('allowPageDutyExceptions === true') &&
  floorApprovalGuard.includes('const hasAdminDutyOverride = (row,teacherId) =>\n        (Array.isArray(row?.adminManualDutyOverrideTeacherIds)') &&
  floorApprovalGuard.includes('allowPageDutyExceptions === true &&\n          Array.isArray(row?.adminManualSignatureExceptionTeacherIds)') &&
  floorApprovalGuard.includes('adminManualSignatureExceptionTeacherIds') &&
  specialApprovalGuard.includes('const hasAdminDutyOverride = (row, teacherId) =>\n        (Array.isArray(row?.adminManualDutyOverrideTeacherIds)') &&
  specialApprovalGuard.includes('allowPageDutyExceptions === true &&\n          Array.isArray(row?.adminManualSignatureExceptionTeacherIds)') &&
  specialApprovalGuard.includes('const overridden = hasAdminDutyOverride(committee,teacher.id)') &&
  specialApprovalGuard.includes('signatureAdminExplicit = allowPageDutyExceptions === true') &&
  specialApprovalGuard.includes('adminManualSignatureSameDayExceptionTeacherIds') &&
  specialApprovalGuard.includes('const approvedSignatureOverlap = hasAdminSignatureException(committee,teacher.id)') &&
  specialApprovalGuard.includes('if (hasSpecialDuty && !approvedSpecialOverlap && !approvedSignatureOverlap)') &&
  specialApprovalGuard.includes('allowPageDutyExceptions === true') &&
  specialApprovalGuard.includes('adminManualSignatureExceptionTeacherIds') &&
  rules.includes('options.allowPageSignatureExceptions === true') &&
  rules.includes('adminManualSignatureSameDayExceptionTeacherIds') &&
  rules.includes('adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds') &&
  payloadValidation.includes('adminManualSignatureSameDayExceptionTeacherIds') &&
  payloadValidation.includes('adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds') &&
  payloadValidation.includes('signatureSameDayExceptionTeacherIds') &&
  payloadValidation.includes('signatureGrade12ExceptionTeacherIds') &&
  !specialCandidatePolicy.includes('hasAdminApprovedOverlapWithDuty') &&
  browserTests.includes('General Admin duty override never bypasses a real special-committee time overlap') &&
  browserTests.includes('daily signature approval General Admin exception approves a special committee overlap and persists its exact scope') &&
  browserTests.includes('admin-special-page-approved-overlap') &&
  browserTests.includes('signatureOverrideOutsidePage'),
  'Only the explicit daily-signature General Admin exception may waive a real special-session overlap; the normal interactive editor and automatic allocator must continue rejecting it.');

const storageSelectionPolicy = interactiveEditor.split('function dayStatus')[1]?.split('function dropMove')[0] || '';
assert.ok(storageSelectionPolicy.includes('available-special') &&
  interactiveEditor.includes('function hasSpecialDutyOverlapOnDate') &&
  interactiveEditor.includes('some(row=>specialDuty(teacher,row))'),
  'A special-committee duty must remain selectable only for non-overlapping target periods');
assert.match(interactiveEditor, /\.matrix-empty\{min-height:42px;background:#fff(?:;[^}]*)?\}/,
  'A teacher-day matrix cell with no correction, floor, special or committee task must remain entirely white.');
assert.ok(interactiveEditor.includes('function renderHoursHeader(rows)') &&
  interactiveEditor.includes('function renderHoursKpis(rows,stats)') &&
  interactiveEditor.includes('function renderHoursFooter()') &&
  interactiveEditor.includes('class="matrix-index-head"') &&
  interactiveEditor.includes('class="matrix-teacher-head"') &&
  interactiveEditor.includes('class="matrix-days-head"') &&
  interactiveEditor.includes('class="matrix-core-head"') &&
  interactiveEditor.includes('class="matrix-g12-head"') &&
  interactiveEditor.includes('class="matrix-total-head"') &&
  interactiveEditor.includes('class="hours-sheet-footer"'),
  'Interactive hours report must preserve the user reference sheet columns, navy/gold header, KPI strip and footer signatures.');
assert.ok(interactiveEditor.includes('data-editor-cancel-proposal') && interactiveEditor.includes("byId('edm-proposal-discard')"),
  'The interactive proposal editor must preserve the existing cancel-preview action');
assert.ok(interactiveEditor.includes('approvalDisabled=!approvalButton||approvalButton.disabled||approvalButton.classList.contains(\'hidden\')') &&
  interactiveEditor.includes("data-editor-approve'+(approvalDisabled?' disabled':'')"),
  'The editor approval control must mirror the general-administrator authorization state');
assert.match(interactiveEditor, /function patchMatrixAfterSave\([\s\S]*?renderTeacherDayMatrix\(rows,'edit',stats,affectedIds\)/,
  'Interactive matrix moves must rerender only the affected teacher rows.');
assert.match(interactiveEditor, /data-editor-matrix-teacher=/,
  'Teacher rows must expose stable identities for surgical DOM updates.');
assert.match(interactiveEditor, /data-editor-matrix-order=/,
  'Teacher matrix rows must retain their original directory order across incremental updates.');
assert.match(interactiveEditor, /partialRows\.forEach\(nextRow=>\{[\s\S]*?body\.insertBefore\(nextRow,before\|\|null\)/,
  'Incremental teacher row updates must reinsert only changed rows at their stable sort positions.');
assert.match(interactiveEditor, /affectedIds\.forEach\(id=>\{[\s\S]*?if\(current\)current\.remove\(\);[\s\S]*?partialRows\.forEach\(nextRow=>\{[\s\S]*?body\.insertBefore\(nextRow,before\|\|null\)/,
  'The matrix must remove and reinsert only affected rows while preserving every unaffected DOM row.');
assert.match(interactiveEditor, /affectedIds\.forEach\(id=>\{[\s\S]*?current\.remove\(\)/,
  'The matrix must remove stale affected rows when a drag changes a teacher search match.');
assert.ok(html.includes('src="' + distributionManagerScriptHref + '"'),
  'Exam Control must load the versioned distribution manager');
assert.equal(html.split(reserveManagerScriptHref).length - 1, 1,
  'Exam Control must load exactly one reserve teacher manager');
assert.ok(html.includes('src="' + reserveManagerScriptHref + '"') &&
  html.indexOf(distributionManagerScriptHref) < html.indexOf(reserveManagerScriptHref) &&
  html.indexOf(reserveManagerScriptHref) < html.indexOf(officialPrintCenterScriptHref),
  'Reserve manager must load after its distribution API and before the print center');
assert.ok(sw.includes("'" + reserveManagerScriptHref + "'") &&
  sw.includes("'" + officialPrintCenterScriptHref + "'"),
  'The Service Worker must precache the reserve manager and the updated daily signature renderer');
assert.ok(html.includes('id="edm-reserve-settings"') &&
  html.indexOf('id="edm-reserve-settings"') < html.indexOf('id="edm-floor-monitor-settings"') &&
  html.includes('id="modal-exam-reserve-manager"'),
  'The reserve entry and modal must sit above the unchanged floor-monitor settings entry');
assert.ok(reserveManager.includes('index += 3') &&
  reserveManager.includes('erm-check-column') &&
  reserveManager.includes('textarea id="erm-manual-names"') &&
  reserveManager.includes('حفظ الاحتياط'),
  'Reserve selector must show three names per compact column, accept pasted names and save them together');
assert.ok(distributionManager.includes('window.ExamReserveManagerAPI') &&
  distributionManager.includes('isCoreTeacherUnavailableOnDate') &&
  distributionManager.includes('ConstraintValidator.isGradingReleaseDay') &&
  distributionManager.includes('floorMonitorAssignments') &&
  distributionManager.includes('reserveTeacherAssignments'),
  'Reserve candidates must use same-day duty and correction availability checks and persist independently');
const floorSaveStart = distributionManager.indexOf('async function saveManualFloorMonitorDay');
const floorSaveEnd = distributionManager.indexOf('async function resolveLegacyFloorMonitorSelection', floorSaveStart);
const floorSaveSource = distributionManager.slice(floorSaveStart, floorSaveEnd);
const inlineFloorStart = distributionManager.indexOf('async function saveManualFloorMonitorName');
const inlineFloorEnd = distributionManager.indexOf('async function saveMonitorSeatPolicy', inlineFloorStart);
const inlineFloorSource = distributionManager.slice(inlineFloorStart, inlineFloorEnd);
assert.ok(cloud.includes('saveFloorMonitorAssignments: saveExamFloorMonitorAssignments') &&
  cloud.includes("examControlRequest('save_floor_monitor_assignments'") &&
  floorSaveSource.includes('window.ExamControlCloud.saveFloorMonitorAssignments') &&
  !floorSaveSource.includes('persistDutyEditAtomically') &&
  !floorSaveSource.includes('requireDraftEditWorkspaceAccess') &&
  !floorSaveSource.includes('activeMode') &&
  cloud.includes('getOfficialIndependentLedgers') &&
  inlineFloorSource.includes('window.ExamControlCloud.saveFloorMonitorAssignments') &&
  !inlineFloorSource.includes('persistDutyEditAtomically') &&
  floorMonitorManager.includes('حفظ الفترة مستقلاً') &&
  floorMonitorManager.includes('سجل مراقبي الدور مستقل عن مسودة التشكيلة'),
  'Floor-monitor manager and in-page controls must save to the independent ledger, not the distribution draft');
assert.ok(payloadValidation.includes('validIndependentFloorMonitorLedger') &&
  browserTests.includes('save_floor_monitor_assignments') &&
  browserTests.includes('const savesBeforeIndependentFloor') &&
  browserTests.includes('activeMode:window.ExamDistributionWorkspace?.activeMode || null') &&
  browserTests.includes('whatsappHasNewExternalFloorMonitor'),
  'Independent floor-monitor persistence must have server validation and browser regression coverage');


const reserveContextStart = distributionManager.indexOf('function getReserveTeacherContext(');
const reserveContextEnd = distributionManager.indexOf('function getAvailableReserveTeachers', reserveContextStart);
const reserveContextSource = distributionManager.slice(reserveContextStart, reserveContextEnd);
assert.match(reserveContextSource, /getActiveCommittees\(\)[\s\S]*?getExamPeriodGroups\(schedule\)/,
  'Reserve periods must be grouped from effective per-class committee rows, not raw exam rows');
assert.doesNotMatch(reserveContextSource, /state\.examSchedule/,
  'Reserve context must not fall back to raw schedule rows with missing class-level period IDs');
assert.ok(browserTests.includes('reserve teacher manager derives Grade 11 periods from per-class official settings'),
  'A browser regression must reproduce the saved Grade 11 mixed-period schedule in reserve management');
assert.ok(officialPrintCenter.includes('reserveSectionHtml(pageReserves,pageReserveHeights)') &&
  officialPrintCenter.includes('floorSectionHtml(pageFloors,pageFloorHeights)') &&
  officialPrintCenter.includes('reserveTeachers:reserveTeachers') &&
  officialPrintCenter.includes('data-reserve-count='),
  'Daily signature PDF must add an independently counted reserve table before the floor-monitor table');
assert.ok(officialPrintCenter.includes('signature-duty-grid') &&
  officialPrintCenter.includes('grid-template-columns:repeat(2,minmax(0,1fr))') &&
  officialPrintCenter.includes('floor-duty-title">مراقب الدور') &&
  !officialPrintCenter.includes('var dailyReserveGroups = periodModels.map') &&
  officialPrintCenter.includes('var periodModels = periods.map'),
  'Daily signature PDF must put the exact reserve and floor-monitor headings side by side while keeping each period separate');
assert.ok(officialPrintCenter.includes('signatureFloorRowMetrics(item,true)') &&
  officialPrintCenter.includes('.signature-duty-grid .floor-duty-table .floor-name{width:68%!important;padding:.5mm 1mm!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:12.2pt!important;'),
  'Reserve and floor-monitor rows must share the compact measured typography and size');
assert.ok(html.includes('exam-command-interactive-editor.js?v=20261231-exam-perf-1'),
  'The refreshed interactive distribution editor must be included in the page assets.');
assert.ok(officialPrintCenter.includes('Math.max(8.9, lines * oneSeatLineHeight + 1)') &&
  officialPrintCenter.includes('var(--sig-duty-row-height,8.9mm)!important') &&
  officialPrintCenter.includes('.reserve-duty-table .floor-name{width:68%!important;font-family:"Noto Sans Arabic",sans-serif!important;font-size:12.2pt!important;') &&
  officialPrintCenter.includes('<th>اسم المعلم</th>'),
  'Reserve and floor rows must match one half-row monitor seat in Grade 10/11 and use the correct reserve heading');
assert.ok(distributionManager.includes('function canUseAdminPageDutyExceptions()') &&
  distributionManager.includes('manualSameDayAssignmentOverrideTeacherIds') &&
  distributionManager.includes('manualCorrectionAfternoonOverrideTeacherIds') &&
  distributionManager.includes('isFirstPeriodSupportPair') &&
  distributionManager.includes('reserveCommitteePair') &&
  distributionManager.includes('dashboardManualOverride'),
  'Scoped duty exceptions and one-seat overrides must remain restricted to General Admin in approved edit mode');
assert.ok(browserTests.includes('admin edit permits and persists one monitor across two non-overlapping periods only') &&
  browserTests.includes('admin edit allows morning correction release with a second-period committee') &&
  browserTests.includes('manual external committee-seat name saves and reloads without a directory user id') &&
  browserTests.includes('admin can save one monitor on one committee without changing the stage-wide two-seat policy') &&
  browserTests.includes('admin edit exposes only the first-period reserve and floor pairings with second-period committees'),
  'Browser regressions must exercise all newly requested administrator-only exception scenarios');
assert.ok(html.includes('reserveTeacherAssignments: officialLedgers.reserveTeacherAssignments') &&
  html.includes('delete core.reserveTeacherAssignments') &&
  html.includes('activeWorkspace.independentLedgers = cloneExamIndependentLedgers') &&
  html.includes('independentLedgersBase') &&
  html.includes('setLiveExamIndependentLedgers(getOfficialExamIndependentLedgers())') &&
  html.includes('examDistributionWorkspace.officialLedgers = cloneExamIndependentLedgers'),
  'Official reserve ledgers must remain at the envelope root while edit-workspace ledger deltas are held separately until approval');
const reserveSaveStart = distributionManager.indexOf('async function saveReserveTeacherSelection');
const reserveSaveEnd = distributionManager.indexOf('window.ExamDistributionManagerAPI', reserveSaveStart);
const reserveSaveSource = distributionManager.slice(reserveSaveStart, reserveSaveEnd);
assert.ok(reserveSaveSource.includes('window.ExamControlCloud.saveReserveAssignments') &&
  !reserveSaveSource.includes('requireDraftEditWorkspaceAccess') &&
  !reserveSaveSource.includes('persistDutyEditAtomically'),
  'Saving reserve names must use the independent cloud action without entering or approving a distribution workspace');
assert.ok(cloud.includes("examControlRequest('save_reserve_assignments'") &&
  cloud.includes('reserve_teacher_assignments: normalized') &&
  cloud.includes('expected_revision: examCloudRevision'),
  'The reserve client API must save only the independent reserve ledger with a revision guard');
assert.ok(payloadValidation.includes('validReserveTeacherAssignments') &&
  payloadValidation.includes('"reserveTeacherAssignments"') &&
  payloadValidation.includes('export function validReserveTeacherAssignments'),
  'Cloud payload validation must validate independent reserve records at the schema-v8 envelope boundary');
assert.ok(distributionManager.includes('getActiveCommittees()') &&
  distributionManager.includes('releaseSubjectGroups'),
  'Floor-monitor period and subject groups must derive from the effective per-class committee schedule');
const floorContextStart = distributionManager.indexOf('function getIndependentFloorMonitorContext(');
const floorContextEnd = distributionManager.indexOf('async function saveIndependentFloorMonitorSelection', floorContextStart);
assert.doesNotMatch(distributionManager.slice(floorContextStart, floorContextEnd), /state\.examSchedule/,
  'Floor-monitor context must not read raw Grade 11 schedule rows with missing per-class period settings');
assert.ok(floorMonitorManager.includes('const clockLabel = minutes =>') &&
  floorMonitorManager.includes('clockLabel(period.startMin)') &&
  floorMonitorManager.includes('clockLabel(period.endMin)') &&
  floorMonitorManager.includes('data-fm-period='),
  'Floor-monitor period cards must display actual start and end times for each effective schedule period.');
assert.ok(html.includes('id="exam-distribution-manager"') &&
  html.includes('id="edm-date-list"') && html.includes('id="edm-committee-body"') &&
  html.includes('id="edm-auto-run"'),
  'The distribution manager must expose the date summary, committee table and explicit whole-period allocation action');
assert.ok(html.includes('id="edm-home-view"') &&
  html.includes('data-edm-home-action="edit"') &&
  html.includes('data-edm-home-action="new"') &&
  html.includes('data-edm-home-action="settings"') &&
  html.includes('id="edm-workspace-view"') &&
  html.includes('id="edm-settings-view"'),
  'Distribution management must begin with the three-card landing and separate workspace/settings views');
assert.ok(distributionManager.includes("async function openWorkspaceFromLanding(mode)") &&
  distributionManager.includes("async function openSettingsFromLanding()") &&
  distributionManager.includes("applyManagerView('home')") &&
  distributionManager.includes("workspace.begin(mode)"),
  'The three distribution cards must navigate to the existing isolated edit/new workspace APIs');
const mainInlineScriptTag = ["<", "script", ">"].join("");
const cloudScriptPosition = html.indexOf(cloudScriptHref);
const distributionManagerPosition = html.indexOf(distributionManagerScriptHref);
const printGatesPosition = html.indexOf(printGatesScriptHref);
const mainOrchestratorPosition = html.lastIndexOf(mainInlineScriptTag);
assert.ok(cloudScriptPosition < distributionManagerPosition &&
  distributionManagerPosition < printGatesPosition &&
  printGatesPosition < mainOrchestratorPosition,
  'The distribution manager must load after cloud persistence and before the main application orchestrator');
assert.ok(distributionManager.includes('function renderDates(') &&
  distributionManager.includes('function renderDetails(') &&
  distributionManager.includes('function saveManualChange(') &&
  distributionManager.includes('function runAutoAllocation('),
  'The distribution manager must implement date summaries, committee details, manual updates and explicit auto-allocation');
assert.ok(distributionManager.includes('StorageManager.save()') &&
  distributionManager.includes('flushExamCloudSave()') &&
  distributionManager.includes('runDistribution(true)'),
  'Manual and automatic allocation changes must use the existing cloud-save and authorized distribution paths');
assert.match(rules, /analyzeGradingReleaseDates\(committees, teacherRoster, scheduleRows, baseReleaseMap/);
assert.match(distributionManager, /async function analyzeGradingReleaseDates\(\)[\s\S]*?ConstraintValidator\.analyzeGradingReleaseDates/);
assert.match(distributionManager, /row\.recommendationAnalyzed&&row\.recommendedReleaseDate/);
assert.ok(html.includes('id="edm-release-analyze"') && html.includes('id="edm-release-analysis-status"'),
  'The correction-release panel must expose an explicit admin analysis action and status.');
assert.match(distributionManager, /لم يتغير أي تاريخ أو توزيع محفوظ/);
assert.ok(rules.includes(".replace(/\\s+/g,' ').trim()"),
  'Release tokens must normalize Arabic subject whitespace instead of matching literal backslashes.');
assert.match(rules, /const requiredNationality = String\(getRequiredMonitorNationality\(committee\) \|\| ''\)/,
  'Critical-day analysis must enforce the existing one-seat nationality policy.');
assert.match(rules, /function getGradingGroupsForExam\(exam\)[\s\S]*?const actualSubject = String\(exam\?\.subject \|\| ''\)\.trim\(\);[\s\S]*?const keys = actualSubject[\s\S]*?normalizeTeacherExamSubject\(actualSubject\)/,
  'Release triggers must be derived from the actual subject field, never linked beneficiary subject keys.');
assert.doesNotMatch(rules, /exam\?\.subjKeys/,
  'The trigger-group resolver must not read beneficiary-link subject keys.');
assert.match(rules, /const rawSubjectKeys = isTrackSubject[\s\S]*?\),\s*subjectLabel\s*\]/,
  'The actual exam subject must always remain among beneficiary match keys even when legacy subjKeys omit it.');
assert.match(rules, /const configuredGroups = this\.getGradingGroupsForExam\(\{\s*subject: subjectKey\s*\}\)/,
  'The actual exam subject alone must trigger a release; beneficiary subject keys must not become triggers.');
assert.match(rules, /const legacyScienceGroupsBySubject = \{[\s\S]*?'الفيزياء': \['science-physics'\][\s\S]*?'الكيمياء': \['science-chemistry'\][\s\S]*?'العلوم البيئية': \['science-environmental','science-biology'\]/,
  'Approved legacy Science specialty decision keys must remain readable after the directory groups are unified.');
assert.match(rules, /const specialtyKey = row\.groupId === 'science' && row\.releaseScope[\s\S]*?normalizeKey\(row\.subjectKey \|\| row\.subjectLabel/,
  'Science specialty release decisions must retain independent consecutive-day validation after group unification.');
assert.match(rules, /const hasApprovedLegacyBiologyRelease = !!\([\s\S]*?decisions\[legacyBiologyKey\][\s\S]*?status === 'release'[\s\S]*?\)/,
  'Biology may only retain a release from an already-approved legacy decision; it must not become a new trigger.');
assert.match(rules, /legacyBiologyOnly \? 'legacy-biology'/,
  'Legacy Biology releases must remain limited to the Biology teacher cohort.');
assert.doesNotMatch(rules, /subject: subjectLabel,\s*subjKeys: subjectMatchKeys/,
  'Linked beneficiary subjects must not leak into the correction-release trigger decision.');
assert.match(rules, /const standbyPlanner=window\.ExamDistributionEngine\?\.StandbyAllocator/,
  'Critical-day analysis must evaluate the mobile-reserve planner.');
assert.match(rules, /const reservePlan=standbyPlanner\.plan\([\s\S]*?plannedAll,[\s\S]*?roster,[\s\S]*?map,\s*\[\],[\s\S]*?state\.standbyRequiredPerPeriod \?\? 1/,
  'Reserve ranking must use the shared planner over the candidate schedule without synthesizing a duplicate workload ledger.');
assert.match(rules, /state\.pendingDistributionProposal\?\.grade12Committees/,
  'Critical-day release analysis must include proposed, not-yet-approved Grade 12 duties.');
assert.match(rules, /const paidGrade12Source=Array\.isArray\(state\.pendingDistributionProposal\?\.grade12Committees\)[\s\S]*?:\(Array\.isArray\(state\.assignments\)\?state\.assignments:\[\]\)[\s\S]*?proposedGrade12=paidGrade12Source\.filter\(isPaidCommittee\)/,
  'Critical-day analysis must use proposed Grade 12 duties when a new proposal is active, otherwise the saved official Grade 12 duties.');
assert.match(rules, /proposedPaidTeacherDates.has\(String\(teacher\.id\)\+'\\|'\+normalizeDate\(date\)\)/,
  'Proposed paid Grade 12 recipients must be excluded while matching core committee seats, not only from reserve.');
assert.match(rules, /state\.standbyRequiredPerPeriod \?\? 1,[\s\S]*?proposedGrade12/,
  'The critical-day reserve projection must pass proposed Grade 12 committees into the shared planner.');
assert.match(rules, /reserveEvaluationAvailable=false[\s\S]*?reserveEvaluationAvailable===true/,
  'A failed or empty reserve projection must never be presented as a complete day.');
assert.match(rules, /reserveShortage=null;[\s\S]*?reserveEvaluationAvailable=false/,
  'A failed partial reserve projection must clear its availability flag as well as its counts.');
assert.match(rules, /تعذر التحقق من الاحتياط الأساسي لهذا اليوم/,
  'The admin must see an explicit unverified-reserve warning if reserve scoring fails.');
assert.match(html, /floorDuties\.forEach\(record => \{[\s\S]*?addActualDuty\(record\?\.teacherId, duty\)/,
  'Floor-monitor duties must contribute to actual supervision load through the shared reserve ledger.');
assert.match(html, /const isPaidRecord = item => typeof isGrade12CommitteeRecord === 'function'[\s\S]*?isGrade12CommitteeRecord\(item\)/,
  'The live reserve planner must identify Grade 12 paid assignments through the shared stage-record helper.');
assert.match(html, /paidAssignments\.forEach\(item => \{[\s\S]*?assigned\.add\(String\(id\)\)/,
  'The live reserve plan must exclude paid Grade 12 teachers from the same-date core reserve pool.');
assert.match(html, /assigned\.add\(String\(id\)\)/);
assert.match(distributionManager, /row\.reserveShortage[\s\S]*?row\.reserveAdditionalAvailable/,
  'The admin must see primary and additional reserve coverage beside each critical-day recommendation.');
assert.match(distributionManager, /const affected=roster\.filter\(teacher=>[\s\S]*?ConstraintValidator\.isGradingReleaseDay\(teacher,date,releasePlan\.releaseMap\)/,
  'Moving a correction date must check every teacher affected by the subject cohort, not only the dragged teacher.');
assert.match(distributionManager, /const committee=assignments\.find\(item=>dayKey\(item\.date\)===date[\s\S]*?const special=specialRecords\.find\(item=>dayKey\(item\.date\)===date[\s\S]*?floorChecker\(teacher,\{date\}\)/,
  'The complete correction cohort must be free of committee, special-committee and floor-monitor duties on the target date.');
const correctionMoveStart = distributionManager.indexOf('async function moveCorrectionReleaseDate');
const correctionMoveEnd = distributionManager.indexOf('window.ExamDistributionManagerAPI', correctionMoveStart);
const correctionMoveSource = distributionManager.slice(correctionMoveStart, correctionMoveEnd);
assert.match(correctionMoveSource, /const officialSnapshotBeforeMove=JSON\.stringify\(envelopeBeforeMove\?\.officialSnapshot\|\|null\)/,
  'Correction moves must capture the official snapshot before saving.');
assert.match(correctionMoveSource, /persistedDraftDecision\?\.status==='release'[\s\S]*?officialSnapshotUnchanged/,
  'A successful correction move must be saved in the edit draft while the official snapshot remains unchanged.');
assert.doesNotMatch(correctionMoveSource, /state\.distributionDirty!==true/,
  'An already-dirty edit draft must not be reported as a failed correction move after it is safely persisted.');
assert.match(browserTests, /moving a correction date remains a successful edit-draft save when other draft changes already exist/,
  'A pre-existing dirty edit draft must retain a moved correction date without changing the official snapshot.');


assert.match(rules, /if\(required<2&&lock\.inv2Id\)invalidFixed\+\+/,
  'A fixed second-seat pin must invalidate a one-seat committee in critical-day coverage analysis.');
assert.match(rules, /const shortage=Math\.max\(invalidFixed,Math\.max\(0,required-matched\)\)/,
  'Critical-day coverage must count an invalid extra locked seat once, without double-counting the same unfilled committee seat.');
assert.match(rules, /reserveShortage=dayPeriods\.reduce/);
assert.match(rules, /best\.reserveShortage>0[\s\S]*?الاحتياط الأساسي ناقص/);

assert.match(html, /StandbyAllocator: Object\.freeze/);
assert.match(html, /standbyPlanner\.plan|StandbyAllocator/);
assert.match(interactiveEditor, /edm-ie-storage\{position:static;top:auto;align-self:start;display:flex;flex-direction:column;width:100%;max-width:245px;height:auto;max-height:none;overflow:visible/,
  'The storage panel must follow normal page flow and must not cover the committee matrix.');
assert.match(interactiveEditor, /edm-ie-pools\{max-height:58vh;min-height:120px;overflow-y:auto/,
  'The teacher pools must keep their own bounded vertical scroll area.');
assert.match(browserTests, /storageLayout\.position\)\.not\.toBe\('sticky'\)[\s\S]*storageLayout\.poolsOverflowY\)\.toBe\('auto'/,
  'The browser suite must verify normal-flow storage placement and internal pool scrolling.');
const dragOverSource = interactiveEditor.slice(
  interactiveEditor.indexOf('function dragOver(event) {'),
  interactiveEditor.indexOf('function dragLeave(event) {')
);
assert.match(dragOverSource, /const mode=currentMode\(\);[\s\S]*const kind=dragPayload\?\.kind;/,
  'Drag-over handling must cache the current mode and drag kind once per event.');
assert.doesNotMatch(dragOverSource, /const staging=event\.target\.closest[\s\S]*const pool=event\.target\.closest[\s\S]*const seat=event\.target\.closest[\s\S]*const matrixCell=event\.target\.closest/,
  'Drag-over handling must not resolve all possible targets eagerly.');
assert.match(browserTests, /__dragOverPools[\s\S]*?__pointerMovePools[\s\S]*?dragOverPools\.includes\("held"\) \|\| pointerMovePools\.includes\("held"\)[\s\S]*?__dragOverForbiddenTargets[\s\S]*?toEqual\(\[\]\)/,
  'The browser suite must prove a seat-to-hold drag reaches the held pool through native drag or the pointer fallback without crossing another editor drop target.');
assert.match(interactiveEditor, /function pointerDragMove\(event\)[\s\S]*?dragOver\(\{[\s\S]*?function pointerDragEnd\(event,cancelled=false\)[\s\S]*?void drop\(syntheticDrop\)/,
  'Pointer fallback must pass through the same drag validation and final drop mutation path.');
assert.match(browserTests, /"\[data-editor-staging-drop\]"[\s\S]*?'\[data-editor-matrix-drop="true"\]'[\s\S]*?'\[data-editor-correction-drop="true"\]'[\s\S]*?'\[data-editor-drop="true"\]'/,
  'The seat-to-hold drag regression must explicitly monitor staging, matrix, correction and committee-seat targets.');
assert.match(browserTests, /__standbyPlanGetterCalls[\s\S]*?callsAfterDisplayRedraw\)\.toBe\(callsBeforeFilter\)[\s\S]*?callsAfterFloorChange\)\.toBeGreaterThan\(callsAfterDisplayRedraw\)/,
  'The reserve-plan test must prove cache reuse on redraw and a planner pass after floor-duty changes.');
assert.match(interactiveEditor, /function standbyCacheSnapshot\([\s\S]*?function getCachedStandbyPlan\([\s\S]*?cacheKey===standbyPlanCacheKey[\s\S]*?standbyPlanCacheValue/,
  'Interactive redraws must reuse a content-keyed reserve plan and invalidate it when plan inputs change.');
assert.match(browserTests, /Display-only redraws should reuse the reserve result[\s\S]*?state\.floorMonitorAssignments = \[/,
  'The browser suite must cover reserve-cache reuse and invalidation after a floor-duty change.');
assert.match(html, /plan\(committees, roster, releaseMap, teacherStats, requiredPerPeriod = 1, additionalAssignments = \[\]\)/,
  'The reserve planner must accept proposed Grade 12 duties without saving them as official assignments.');
assert.match(html, /grade12Plan\.committees/,
  'The new-distribution flow must pass its proposed paid Grade 12 assignments into reserve conflict checks.');
const reserveAssignedSetIndex = html.indexOf('const assigned = assignedByDate.get(date) || new Set();');
const reservePaidFilterIndex = html.indexOf('paidAssignments.forEach(item =>', reserveAssignedSetIndex);
assert.match(html, /const rosterById = new Map\(\)[\s\S]*?const people = \[\.\.\.rosterById\.values\(\)\]/,
  'Duplicate teacher IDs must be collapsed before reserve candidates are generated.');
assert.match(html, /endMin:\s*Number\.isFinite\(Number\(record\?\.endMin\)\)[\s\S]*?periodId:\s*periodId\s*\|\|\s*String\(getExamPeriodId\(scheduled\)\)/,
  'Standby floor workload must preserve the resolved full scheduled interval and period identity for deduplication.');
assert.ok(html.includes('const dutyIdentity = (record, teacherId)') &&
  html.includes('const workloadById = new Map(people.map(teacher') &&
  html.includes('floorDuties.forEach(record => {'),
  'Reserve workload must include the current core, Grade 12, special and floor-monitor duty ledgers.');
assert.ok(reserveAssignedSetIndex >= 0 && reservePaidFilterIndex > reserveAssignedSetIndex,
  'Paid Grade 12 same-day exclusions must run after the per-date assigned-teacher set is initialized.');
assert.ok(html.includes('const hours = Number(stat.hours || 0);'),
  'The reserve planner must not add specialCommitteeHours twice after it is already included in hours.');
assert.ok(/ConstraintValidator\.validateSchedule\(\s*list/.test(distributionManager) &&
  distributionManager.includes('violations.length === 0'),
  'A day must not show complete when its assignments contain same-day or eligibility violations');
assert.doesNotMatch(distributionManager, /indexedDB|localStorage|examControlRequest\s*\(/,
  'The distribution manager must not create an independent database or bypass the official cloud API');
for (const helper of [
  'readExamLocalCache','writeExamLocalCache','canonicalExamJson','exportExamLocalRecovery',
  'getExamCloudLastSyncedAt','markExamCloudSyncSuccess','setExamCloudStatus',
  'requestExamControlSessionFromBroadcastChannel','requestExamControlSessionFromOpener',
  'requireExamManageAccess','examControlRequest','queueExamCloudSave','flushExamCloudSave',
  'bootExamCloud','requestExamAdminPin','resetExamObserversWithAdminPin',
  'executeExamControlReset','revalidateExamAccess','applyExamReadOnlyMode'
]) {
  assert.match(cloud, new RegExp('(async\\s+)?function\\s+' + helper + '\\s*\\('),
    'Cloud/session module must retain ' + helper);
  assert.doesNotMatch(html, new RegExp('(async\\s+)?function\\s+' + helper + '\\s*\\('),
    'Cloud/session function must not be duplicated in the main HTML: ' + helper);
}
assert.ok(cloud.includes('const EXAM_CONTROL_IS_PREVIEW') && cloud.includes('const EXAM_CONTROL_API ='),
  'Official-origin/API configuration must remain in the cloud module');
assert.ok(cloud.includes('const requestTimeout = setTimeout(() => controller.abort(), 20000)') &&
  cloud.includes("error.code = timedOut ? 'EXAM_CLOUD_TIMEOUT' : 'EXAM_CLOUD_NETWORK'") &&
  cloud.includes('clearTimeout(requestTimeout)') &&
  cloud.includes('return false;'),
  'Cloud writes must have a finite timeout and report local-cache write failures');
assert.ok(core.includes('...(Array.isArray(teacher.stageIds) ? { stageIds: teacher.stageIds.slice() } : {})'),
  'Teacher stage eligibility must survive the existing assignment snapshot serializer');
assert.ok(allocation.includes('hasResolvableClassification = teacher.classificationNeedsReview !== true ||') &&
  allocation.includes('getTeacherDirectorySubjectClassification(teacher.subject)'),
  'Allocation candidates must reject unresolved teacher-subject classifications.');
assert.match(rules, /const scheduleSignature = JSON\.stringify\(schedule\.map/);
assert.match(rules, /const floorSignature = JSON\.stringify\(\(Array\.isArray\(state\.floorMonitorAssignments\)/);
assert.match(rules, /const rosterSignature = JSON\.stringify\(\[\.\.\.new Set/);
assert.match(interactiveEditor, /floorSignature:JSON\.stringify\(floors\.map/);
assert.match(interactiveEditor, /scheduleSignature:JSON\.stringify\(schedule\.map/);
assert.match(interactiveEditor, /rosterSignature:JSON\.stringify\(\[\.\.\.new Set\(rosterIds\)/);
assert.match(rules, /hasResolvableClassification = teacher\.classificationNeedsReview !== true \|\|/);
assert.match(html, /hasResolvableClassification = teacher\.classificationNeedsReview !== true \|\|/);
assert.ok(allocation.includes('baseEligibilityByTeacher') &&
  allocation.includes('teacherCanMonitorExamStage(teacher, committee.stageId || committee.grade)') &&
  allocation.includes('!isCoreTeacherUnavailableOnDate(teacher, committee.date, committee)'),
  'Cached allocation eligibility must preserve stage scope and core unavailability constraints');
assert.ok(rules.includes('function teacherCanMonitorExamStage(teacherObj, stageId)') &&
  html.includes("if (!teacherCanMonitorExamStage(teacher, committee.stageId || committee.grade)) {") &&
  html.includes("issues.push('بيانات المعلم غير موجودة في دليل المدرسة.')") &&
  dialogViews.includes('getMonitorReplacementCandidates(c, role, q)'),
  'Swap candidates must use the shared school-directory eligibility validation before enabling replacement');
assert.ok(cloud.includes('const STUDENT_AFFAIRS_API =') &&
  cloud.includes("action: 'admin_reset_exam_observers', pin"),
  'Observer reset must send the entered password to the authenticated Student Affairs server action');
assert.ok(html.includes('id="exam-admin-pin-modal"') &&
  html.includes('id="exam-admin-pin-input"') &&
  html.includes('type="password"'),
  'Observer reset must collect the administrator password in a masked input rather than a phrase prompt');
assert.ok(
  cloud.includes("window.addEventListener('focus', revalidateExamAccess);") &&
  cloud.includes("document.addEventListener('visibilitychange', () => {") &&
  cloud.includes("if (document.visibilityState === 'visible') revalidateExamAccess();") &&
  cloud.includes("window.setInterval(() => {") &&
  cloud.includes("}, 300000);"),
  'Cloud session module must revalidate immediately on focus/return and every five minutes while visible'
);
const storageSaveStart = html.indexOf('      save() {', html.indexOf('const StorageManager = {'));
const storageSaveEnd = html.indexOf('      hydrate(parsed)', storageSaveStart);
const storageSaveSource = html.slice(storageSaveStart, storageSaveEnd);
const failedWriteStart = storageSaveSource.indexOf('if (!writeExamLocalCache(snapshot, examCloudRevision)) {');
const successfulWriteStart = storageSaveSource.indexOf('lastDurableExamSnapshot = JSON.parse(JSON.stringify(snapshot));');
const failedWriteSource = storageSaveSource.slice(failedWriteStart, successfulWriteStart);
assert.ok(failedWriteStart >= 0 && successfulWriteStart > failedWriteStart &&
  failedWriteSource.includes('this.hydrate(lastDurableExamSnapshot, { updateRollbackAnchor: false })') &&
  failedWriteSource.includes("لم يُرسل أي تغيير إلى الخادم") &&
  !failedWriteSource.includes('queueExamCloudSave(snapshot);') &&
  storageSaveSource.indexOf('queueExamCloudSave(snapshot);', successfulWriteStart) > successfulWriteStart &&
  storageSaveSource.includes('return true;'),
  'StorageManager must restore the last durable snapshot and stop before cloud persistence when local recovery writing fails');
const backupImportStart = html.indexOf("document.getElementById('input-import-json').addEventListener('change'");
const backupImportEnd = html.indexOf('// CSV Export', backupImportStart);
const backupImportSource = html.slice(backupImportStart, backupImportEnd);
assert.ok(html.includes('let lastDurableExamSnapshot = null;') &&
  html.includes('options.updateRollbackAnchor !== false') &&
  backupImportSource.includes("examDistributionWorkspace.activeMode !== 'new'") &&
  backupImportSource.includes('const previousCore = cloneExamSnapshot(StorageManager.serializeCore());') &&
  backupImportSource.includes('const previousWorkspace = cloneExamSnapshot(examDistributionWorkspace.workspace);') &&
  backupImportSource.includes('preserveIndependentLedgers: false') &&
  backupImportSource.includes('floorMonitorAssignments: Array.isArray(independentSource?.floorMonitorAssignments)') &&
  backupImportSource.includes('StorageManager.hydrateCore(mergedCore, {') &&
  backupImportSource.includes('examDistributionWorkspace.workspace.payload = cloneExamSnapshot(StorageManager.serializeCore());') &&
  html.includes('options.preserveIndependentLedgers !== false') &&
  html.includes('if (hydrated && preserveIndependentLedgers)'),
  backupImportSource.includes('StorageManager.hydrateCore(previousCore, { skipReleaseOptimization: true });') &&
  !backupImportSource.includes('examDistributionWorkspace.officialSnapshot ='),
  'Backup import must update only an active new-workspace draft, preserve the official baseline, and restore the prior draft on local-save failure');
const approvalStart = html.indexOf('async function approveExamDistributionProposal()');
const approvalSource = html.slice(approvalStart, approvalStart + 14000);
assert.ok(approvalSource.includes('buildReleaseMap(allActiveCommittees, allTeachers') &&
  approvalSource.includes('validateSchedule(') &&
  approvalSource.includes('freshReleasePlan.releaseMap') &&
  approvalSource.includes('localSaved = StorageManager.save();') &&
  approvalSource.includes('if (localSaved !== true)') &&
  approvalSource.includes('لم يُعتمد التوزيع ولم يُرسل أي تغيير إلى الخادم'),
  'Distribution approval must roll back when local recovery persistence fails');
assert.ok(approvalSource.includes('AllocationEngine has already retained only manual pins') &&
  !approvalSource.includes('const lockViolations = [];') &&
  approvalSource.includes('const missingRosterTeachers = [];') &&
  !approvalSource.includes('getFloorMonitorAssignmentIssues(') && !approvalSource.includes('StandbyAllocator'),
  'Final approval must trust eligibility-checked manual pins from the allocator, validate roster membership, and recheck only explicit floor-monitor assignments');
assert.ok(html.includes('let state = {') && html.includes('const StorageManager = {'),
  'Canonical app state and local persistence serializer must remain in the main application');
assert.ok(html.includes('bootExamCloud();'),
  'The main application must retain its original cloud boot call');
assert.ok(!cloud.includes('const StorageManager =') && !cloud.includes('let state ='),
  'Cloud/session module must not own or recreate app state or StorageManager');
for (const helper of ['renderSwapCandidates', 'renderDutyExchangeCandidates']) {
  assert.ok(dialogViews.includes('function ' + helper + '('), 'Dialog view module must retain ' + helper);
  assert.doesNotMatch(html, new RegExp('function\\s+' + helper + '\\s*\\('),
    'Dialog renderer must not be duplicated in main HTML: ' + helper);
}
assert.ok(!html.includes("normalizeExamDutyDate(current.date) === normalizeExamDutyDate(other.date) && examDutyTimesOverlap(current, other)") &&
  !dialogViews.includes("normalizeExamDutyDate(other.date) === normalizeExamDutyDate(current.date) &&\n            examDutyTimesOverlap(current, other)") &&
  html.includes("function sameDayCommitteeExchangeIssue(") &&
  html.includes("const remaining = sourceRows.filter(row =>") &&
  html.includes("const intervals = [...remaining, committee].map(row =>") &&
  html.includes("if (item.start < furthestEnd)") &&
  html.includes("function markSameDayDutyExchangeOverrides(") &&
  html.includes("markSameDayDutyExchangeOverrides(") &&
  html.includes("isCoreTeacherUnavailableOnDate(teacher, committee.date, releasedUid)") &&
  rules.includes("function isTeacherAssignedToGrade12OnDate(teacherId, date, exceptUid = null)") &&
  rules.includes("(!exceptUid || String(item.uid || '') !== String(exceptUid))"),
  'Atomic same-day exchanges must ignore overlap between the two exchanged seats, while still rejecting overlaps with any remaining same-day committee duty and preserving reciprocal Grade 12 eligibility');
assert.ok(html.includes('function openSwapModal(') && html.includes('function commitDutyExchange(') &&
  html.includes('function getDutyExchangeEligibilityError(') && html.includes('function openDutyExchangeModal('),
  'Dialog open/commit and final eligibility checks must remain in the main application');

const replacementToastIndex = html.indexOf('تعذر الاستبدال بسبب:');
const replacementValidationIndex = html.lastIndexOf('if (!state.lastValidation?.ok)', replacementToastIndex);
const capturedValidationIndex = html.indexOf('const failedValidation = state.lastValidation', replacementValidationIndex);
const restoredSnapshotIndex = html.indexOf('restoreDutyEditSnapshot(snapshot)', replacementValidationIndex);
assert.ok(replacementToastIndex >= 0 && replacementValidationIndex >= 0 &&
  capturedValidationIndex > replacementValidationIndex &&
  restoredSnapshotIndex > capturedValidationIndex &&
  html.indexOf('failedValidation.violations', capturedValidationIndex) < restoredSnapshotIndex,
  'A rejected monitor replacement must display the exact final-validation violations captured before rollback');
assert.ok(!dialogViews.includes('StorageManager.save(') && !dialogViews.includes('function commitDutyExchange(') &&
  !dialogViews.includes('function openSwapModal(') && !dialogViews.includes('function runDistribution('),
  'Dialog views must not absorb persistence, authorization actions or allocation orchestration');
assert.ok(managementView.includes('function getFilteredTeachersList('),
  'Management view must retain read-only teacher directory filtering');
assert.ok(!html.includes('function getFilteredTeachersList('),
  'Teacher directory filter projection must not be duplicated in the main HTML');
assert.ok(managementView.includes('filtered=getFilteredTeachersList()'),
  'Teacher renderer must use the extracted filter projection');
assert.ok(html.includes('function importSchoolTeacherDirectory('),
  'School directory import and state mutation must remain in the main application');
assert.ok(managementView.includes('function getG11SectionSetting('),
  'Management view must retain the read-only Grade 11 section settings projection');
assert.ok(!html.includes('function getG11SectionSetting('),
  'Grade 11 section view helper must not be duplicated in the main HTML');
assert.ok(html.includes('getG11SectionSetting(state.examSchedule.find(item => item.id === id), num)'),
  'Grade 11 state-action handler must continue to use the shared view projection');
assert.ok(core.includes('function normalizeG11ClassSettings('),
  'Grade 11 settings sanitizer must remain in the core hydration utilities');
for (const helper of ['renderG11SectionSettingsEditor', 'renderScheduleManager', 'renderTeachers']) {
  assert.ok(managementView.includes('function ' + helper + '('), 'Management view must retain ' + helper);
  assert.doesNotMatch(html, new RegExp('function\\s+' + helper + '\\s*\\('),
    'Management renderer must not be duplicated in main HTML: ' + helper);
}
assert.ok(html.includes('function openScheduleManager(') &&
  html.includes('function saveScheduleManager(') &&
  managementView.includes('function getFilteredTeachersList(') &&
  html.includes('function renderAll('),
  'Schedule open/save and renderAll orchestration must remain in HTML while teacher filtering belongs to management view');
assert.ok(!managementView.includes('function openScheduleManager(') &&
  !managementView.includes('function saveScheduleManager(') &&
  !managementView.includes('function runDistribution(') &&
  !managementView.includes('StorageManager.save('),
  'Management view must not absorb state mutation, saving or allocation orchestration');
assert.ok(html.indexOf(dashboardScriptHref) < html.indexOf(resultsViewScriptHref) && html.indexOf(resultsViewScriptHref) < html.lastIndexOf('<script>'), // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  'Results renderers must load after dashboard and before inline render orchestration');
for (const helper of ['renderResults','renderDailySummary','renderFairnessChart','renderFilteredTables']) {
  assert.ok(resultsView.includes('function ' + helper + '('), 'Results view must retain ' + helper);
  assert.doesNotMatch(html, new RegExp('function\\s+' + helper + '\\s*\\('),
    'Results renderer must not be duplicated in the main HTML: ' + helper);
}
assert.ok(html.includes('function renderAll(') && managementView.includes('function renderTeachers('),
  'Full-app orchestration must remain in HTML while teacher rendering belongs to management view');
assert.ok(!resultsView.includes('StorageManager.save(') && !resultsView.includes('function runDistribution('),
  'Results view must not absorb persistence or allocation orchestration');
assert.ok(html.indexOf(uiHelpersScriptHref) < html.indexOf(dashboardScriptHref) && html.indexOf(dashboardScriptHref) < html.lastIndexOf('<script>'), // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  'Dashboard renderers must load after UI helpers and before inline state/event orchestration');
for (const helper of ['renderDirtyState','renderHeaderStats','openCommandTimelineSlot','renderCommandTimeline','renderCommandPriorityQueue','renderDashboard','renderStage']) {
  assert.ok(dashboard.includes('function ' + helper + '('), 'Dashboard module must retain ' + helper);
  assert.doesNotMatch(html, new RegExp('function\\s+' + helper + '\\s*\\('),
    'Dashboard renderer must not be duplicated in the main HTML: ' + helper);
}
assert.ok(dashboard.includes('let activeCommandTimelineDate = null;') && dashboard.includes('let commandTimelineSlots = new Map();'),
  'Timeline view state must remain with its dashboard renderer');
assert.ok(!dashboard.includes('StorageManager.save(') && !dashboard.includes('function runDistribution('),
  'Dashboard module must not absorb persistence or allocation orchestration');
assert.ok(managementView.includes('function renderScheduleManager(') &&
  managementView.includes('function renderG11SectionSettingsEditor(') &&
  html.includes('function openScheduleManager(') && html.includes('function saveScheduleManager(') &&
  html.includes('function openCommitteeModal('),
  'Schedule renderers must be separate while schedule mutation and committee actions remain in the application');
assert.ok(html.indexOf(uiHelpersScriptHref) < html.lastIndexOf('<script>'), // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  'UI feedback helpers must be available before inline dashboard and event initialization');
assert.ok(!html.includes('function showToast('), 'Toast rendering must not be duplicated in the inline HTML');
assert.ok(!html.includes('function copyTextSafe('), 'Clipboard helper must not be duplicated in the inline HTML');
assert.ok(!html.includes('function fallbackCopy('), 'Clipboard fallback must not be duplicated in the inline HTML');
assert.ok(uiHelpers.includes('function showToast('), 'External UI helper must retain the toast renderer');
assert.ok(uiHelpers.includes('function copyTextSafe('), 'External UI helper must retain safe clipboard copying');
assert.ok(uiHelpers.includes('function fallbackCopy('), 'External UI helper must retain the clipboard fallback');
for (const helper of ['populateSubjectDropdowns', 'setCommandKpiNumber']) {
  assert.ok(uiHelpers.includes('function ' + helper + '('), 'UI module must retain ' + helper);
  assert.doesNotMatch(html, new RegExp('function\\s+' + helper + '\\s*\\('),
    'UI function must not be duplicated in the main HTML: ' + helper);
}
assert.ok(uiHelpers.includes('const commandKpiAnimationFrames = new WeakMap();'),
  'KPI animation bookkeeping must stay with the stateless UI helper');
assert.ok(managementView.includes('function renderTeachers(') && html.includes('function renderAll('),
  'Teacher rendering must be in management view while full-app render orchestration stays in HTML');
assert.ok(resultsView.includes('function renderResults('),
  'Results rendering must remain in the extracted results view module');
assert.ok(dashboard.includes('function renderDashboard('),
  'Dashboard render orchestration must remain in the extracted dashboard module');
for (const helper of ['renderTeacherDirectoryOverview', 'applyTeacherDirectoryGroupTheme']) {
  assert.ok(uiHelpers.includes('function ' + helper + '('), 'UI helpers must retain ' + helper);
  assert.doesNotMatch(html, new RegExp('function\\s+' + helper + '\\s*\\('),
    'Teacher directory presentation helper must not be duplicated in HTML: ' + helper);
}
assert.ok(uiHelpers.includes('function computeTeacherMonitoringCounts(') &&
  uiHelpers.includes('function buildTeacherMonitoringOverviewModel(') &&
  uiHelpers.includes('data-source-mode=') &&
  managementView.includes('buildTeacherMonitoringOverviewModel(') &&
  managementView.includes('state.pendingDistributionProposal') &&
  distributionManager.includes("if (typeof renderTeachers === 'function') renderTeachers();"),
  'Teacher directory overview must mirror the live algorithm proposal and revert to saved assignments on cancellation');

const monitoringCountSource = uiHelpers.match(
  /function computeTeacherMonitoringCounts\(teachers, assignments, committees, specialRecords\) \{[\s\S]*?\n\}/
);
const monitoringModelSource = uiHelpers.match(
  /function buildTeacherMonitoringOverviewModel\([\s\S]*?\n\}/
);
assert.ok(monitoringCountSource, 'Pure actual teacher-monitoring count function must remain available');
assert.ok(monitoringModelSource, 'Proposal/saved monitoring projection model must remain available');
const monitoringCountSandbox = {};
vm.runInNewContext(
  monitoringCountSource[0] + '\n' + monitoringModelSource[0] +
    '\nthis.computeTeacherMonitoringCounts = computeTeacherMonitoringCounts;' +
    '\nthis.buildTeacherMonitoringOverviewModel = buildTeacherMonitoringOverviewModel;',
  monitoringCountSandbox
);
const monitoringCountResult = JSON.parse(JSON.stringify(
  monitoringCountSandbox.computeTeacherMonitoringCounts(
    [
      { id: 'count-1', name: 'معلم 1', nat: 'عماني' },
      { id: 'count-2', name: 'معلم 2', nat: 'وافد' },
      { id: 'count-3', name: 'معلم 3', nat: 'عماني' },
      { id: 'count-4', name: 'معلم 4', nat: 'وافد' },
      { id: 'count-5', name: 'معلم 5', nat: 'عماني' },
      { id: 'count-1', name: 'نسخة مكررة', nat: 'وافد' },
      { name: 'سجل بلا معرّف', nat: 'عماني' }
    ],
    [
      { uid: 'count-g9', inv1Id: 'count-1', inv2Id: 'removed-teacher' },
      { uid: 'count-g10', inv1Id: 'count-1', inv2Id: 'removed-teacher' },
      { uid: 'count-g11', inv1Id: 'count-3', inv2Id: null },
      { uid: 'count-g12', inv1Id: 'count-4', inv2Id: null },
      { uid: 'old-inactive-record', inv1Id: 'count-5', inv2Id: null }
    ],
    [
      { uid: 'count-g9', stageId: 'grade9', requiredMonitorCount: 1 },
      { uid: 'count-g10', stageId: 'grade10', requiredMonitorCount: 2 },
      { uid: 'count-g11', stageId: 'grade11', requiredMonitorCount: 2 },
      { uid: 'count-g12', stageId: 'grade12', requiredMonitorCount: 2 }
    ],
    [
      { stageIds: ['grade9', 'grade10'], requiredMonitorCount: 2, inv1Id: 'count-5', inv2Id: 'count-2' }
    ]
  )
));
assert.deepEqual(monitoringCountResult, {
  directoryTotal: 5,
  assignedTotal: 5,
  unassignedTotal: 0,
  assignedCore: 4,
  assignedGrade12: 1,
  grade9: 3,
  grade10: 3,
  grade11: 1,
  grade12: 1,
  specialTotal: 2,
  assignedOmani: 3,
  assignedExpat: 2,
  assignedUnknownNationality: 0,
  staleAssignmentIds: 1,
  invalidDirectoryEntries: 1
}, 'Monitoring counts must use unique live teacher IDs, include special duties, ignore inactive UID rows, and separate paid Grade 12');

const previewTeachers = [
  { id: 'preview-1', nat: 'عماني' },
  { id: 'preview-2', nat: 'وافد' },
  { id: 'preview-3', nat: 'عماني' },
  { id: 'preview-4', nat: 'وافد' },
  { id: 'preview-5', nat: 'عماني' }
];
const previewSpecial = [{
  stageIds: ['grade9','grade10'], requiredMonitorCount: 2,
  inv1Id: 'preview-5', inv2Id: 'preview-2'
}];
const proposalModel = JSON.parse(JSON.stringify(
  monitoringCountSandbox.buildTeacherMonitoringOverviewModel(
    previewTeachers, [], [], previewSpecial, {
      createdAt: '2026-12-18T09:00:00.000Z',
      committees: [
        { uid: 'proposal-g9', stageId: 'grade9', requiredMonitorCount: 1,
          inv1: { id: 'preview-1' }, inv2: null },
        { uid: 'proposal-g10', stageId: 'grade10', requiredMonitorCount: 2,
          inv1: { id: 'preview-2' }, inv2: null },
        { uid: 'proposal-g11', stageId: 'grade11', requiredMonitorCount: 2,
          inv1: null, inv2: { id: 'external:monitor-preview', name: 'مراقب خارجي', externalManual: true } }
      ],
      grade12Committees: [
        { uid: 'proposal-g12', stageId: 'grade12', requiredMonitorCount: 2,
          inv1: { id: 'preview-4' }, inv2: null }
      ]
    }
  )
));
assert.equal(proposalModel.isProposalPreview, true);
assert.equal(proposalModel.source, 'proposal');
assert.equal(proposalModel.createdAt, '2026-12-18T09:00:00.000Z');
assert.deepEqual(proposalModel.counts, {
  directoryTotal: 5,
  assignedTotal: 4,
  unassignedTotal: 1,
  assignedCore: 3,
  assignedGrade12: 1,
  grade9: 3,
  grade10: 2,
  grade11: 0,
  grade12: 1,
  specialTotal: 2,
  assignedOmani: 2,
  assignedExpat: 2,
  assignedUnknownNationality: 0,
  staleAssignmentIds: 0,
  invalidDirectoryEntries: 0
}, 'The teacher card must show the unapproved algorithm proposal, not stale saved assignments');

const savedModel = JSON.parse(JSON.stringify(
  monitoringCountSandbox.buildTeacherMonitoringOverviewModel(
    previewTeachers,
    [
      { uid: 'saved-g9', inv1Id: 'preview-1', inv2Id: null },
      { uid: 'saved-g10', inv1Id: 'preview-3', inv2Id: null },
      { uid: 'saved-g12', inv1Id: 'preview-4', inv2Id: null }
    ],
    [
      { uid: 'saved-g9', stageId: 'grade9', requiredMonitorCount: 1 },
      { uid: 'saved-g10', stageId: 'grade10', requiredMonitorCount: 2 },
      { uid: 'saved-g12', stageId: 'grade12', requiredMonitorCount: 2 }
    ],
    previewSpecial,
    null
  )
));
assert.equal(savedModel.isProposalPreview, false);
assert.equal(savedModel.source, 'saved');
assert.equal(savedModel.counts.assignedTotal, 5);

const draftModel = JSON.parse(JSON.stringify(
  monitoringCountSandbox.buildTeacherMonitoringOverviewModel(
    previewTeachers,
    [
      { uid: 'saved-g9', inv1Id: 'preview-1', inv2Id: null },
      { uid: 'saved-g10', inv1Id: 'preview-3', inv2Id: null },
      { uid: 'saved-g12', inv1Id: 'preview-4', inv2Id: null }
    ],
    [
      { uid: 'saved-g9', stageId: 'grade9', requiredMonitorCount: 1 },
      { uid: 'saved-g10', stageId: 'grade10', requiredMonitorCount: 2 },
      { uid: 'saved-g12', stageId: 'grade12', requiredMonitorCount: 2 }
    ],
    previewSpecial,
    null,
    'edit'
  )
));
assert.equal(draftModel.isProposalPreview, false);
assert.equal(draftModel.isWorkspaceDraft, true);
assert.equal(draftModel.source, 'draft');
assert.equal(draftModel.workspaceMode, 'edit');
assert.equal(draftModel.counts.assignedTotal, 5);
assert.ok(!uiHelpers.includes('state.') && !uiHelpers.includes('StorageManager') && !uiHelpers.includes('requireExamManageAccess'),
  'Teacher-directory presentation helpers must remain independent from application state and authorization');
assert.ok(!uiHelpers.includes('state.') && !uiHelpers.includes('StorageManager') && !uiHelpers.includes('requireExamManageAccess'),
  'UI feedback helpers must remain independent of application state, storage and authorization');
assert.ok(html.includes('function openConfirmModal(') && html.includes('function markDistributionDirty(') && html.includes('function logAudit('),
  'State-aware UI actions must remain in the main application script');
assert.ok(html.indexOf(allocationScriptHref) < html.lastIndexOf('<script>'), // nosemgrep: javascript.lang.security.audit.unknown-value-with-script-tag.unknown-value-with-script-tag
  'AllocationEngine must be available before the inline runDistribution orchestration');

for (const declaration of ['EXAM_COMMITTEES_VIEWER_MODE', 'SecurityUtils', 'ExamConfig']) {
  assert.ok(core.includes('const ' + declaration),
    'External core script must retain ' + declaration);
}
for (const declaration of ['EXAM_COMMITTEES_VIEWER_MODE', 'SecurityUtils', 'ExamConfig']) {
  assert.doesNotMatch(html, new RegExp('const\\s+' + declaration + '\\b'),
    'Main HTML must not duplicate the extracted ' + declaration + ' declaration');
}
assert.match(core, /function getClassLabel\(/,
  'Core configuration must retain class-label mapping');
assert.match(core, /function replaceSchedule\(/,
  'Core configuration must retain canonical schedule replacement');
for (const helper of ['defaultG11Selection', 'defaultG11CommitteeSubjects', 'makeSampleTeachers', 'toTeacherAssignmentRecord', 'normalizeG11ClassSettings']) {
  assert.match(core, new RegExp('function\\s+' + helper + '\\s*\\('),
    'Core module must retain ' + helper);
  assert.doesNotMatch(html, new RegExp('function\\s+' + helper + '\\s*\\('),
    'Default factory must not be duplicated in main HTML: ' + helper);
}
assert.ok(rules.includes('function normalizeTeacherExamSubject('), 'Teacher-rules module must retain subject normalization');
for (const helper of ['normalizeTeacherDirectoryName', 'classifySchoolDepartment', 'stableSchoolTeacherId', 'getTeacherDirectoryGroups']) {
  assert.ok(rules.includes('function ' + helper + '('), 'Teacher-rules module must retain ' + helper);
  assert.doesNotMatch(html, new RegExp('function\\s+' + helper + '\\s*\\('),
    'Teacher directory pure helper must not be duplicated in the main HTML: ' + helper);
}
assert.ok(html.includes('async function readSchoolTeacherDirectory(') && html.includes('async function importSchoolTeacherDirectory('),
  'School teacher directory read/import handlers must remain in the main application');
assert.ok(managementView.includes('function getFilteredTeachersList(') &&
  !html.includes('function getFilteredTeachersList('),
  'Teacher filtering must remain a read-only projection in the management view, not the main application');
assert.ok(rules.includes('function getActiveCommittees('), 'Teacher-rules module must retain canonical committee generation');
assert.ok(rules.includes('function getMonitorSelectionReason('), 'Teacher-rules module must retain monitor selection explanation rules');
assert.ok(!html.includes('function getMonitorSelectionReason('), 'Monitor selection explanation must not be duplicated in the main HTML');
const reasonStart = rules.indexOf('function getMonitorSelectionReason(');
const reasonEnd = rules.indexOf('// Pure teacher-directory normalization', reasonStart);
const reasonSource = rules.slice(reasonStart, reasonEnd);
assert.ok(reasonSource.includes('teacherStats') && reasonSource.includes('releaseMap'), 'Monitor selection explanation must accept its dependencies explicitly');
assert.ok(!reasonSource.includes('state.') && !reasonSource.includes('StorageManager'), 'Monitor selection explanation must not read global state or storage');
assert.ok(rules.includes('const ConstraintValidator = {'), 'Teacher-rules module must retain the independent constraint validator');
assert.doesNotMatch(html, /function getActiveCommittees\(/, 'Canonical committee generation must not be duplicated in the HTML');
assert.doesNotMatch(html, /const ConstraintValidator = \{/, 'Constraint validation must not be duplicated in the HTML');

for (const declaration of ['function setupExamViewer(', 'function renderExamViewer(', 'function getExamViewerRecords(']) {
  assert.ok(viewer.includes(declaration), 'Extracted viewer must retain ' + declaration);
}
assert.doesNotMatch(html, /function setupExamViewer\(/,
  'Read-only viewer functions must not be duplicated in the main HTML');
assert.doesNotMatch(viewer, /\bstate(?:\.[A-Za-z_$][\w$]*){1,3}\s*(?:\+\+|--|(?:\+|-|\*|\/)\s*=|=(?!=))/,
  'The committee viewer module must remain read-only with respect to shared application state');
assert.match(reports, /function buildOfficialHeaderHtml\(/,
  'The external report engine must retain the official printable report header');
assert.match(reports, /function buildMonitorWhatsAppMessage\(/,
  'The report engine must retain the pure WhatsApp monitor-list formatter');
assert.doesNotMatch(html, /function buildMonitorWhatsAppMessage\(/,
  'The WhatsApp message formatter must not be duplicated in the main HTML');
assert.doesNotMatch(html, /function shareMonitorListToWhatsApp\(/,
  'The legacy print-center WhatsApp action must be removed with the old card interface');
assert.match(reports, /function renderPrintArea\(/,
  'The external report engine must retain the print renderer');
assert.match(reports, /function renderPrintGateChecklist\(/,
  'The external report engine must retain the print-gate presentation');
assert.match(reports, /function updatePrintCenterSummary\(state, gateContext = \{\}\)/,
  'The external report engine must receive the canonical application state for print-center updates');
assert.match(reports, /function renderPrintGateChecklist\(state, gateContext = \{\}\)/,
  'The print-gate checklist renderer must receive the canonical application state explicitly');
assert.match(reports, /const gates = getPrintGateResults\(state, gateContext\)/,
  'The report engine must pass the supplied state to the pure print-gate calculator');
assert.doesNotMatch(reports, /getPrintGateResults\(\)/,
  'No report presentation helper may call the print-gate calculator without an explicit state snapshot');
assert.match(html, /function checkPrintAllowed\(\)\s*\{[\s\S]*?return true;/,
  'Print execution must not be blocked by readiness or completeness conditions');
assert.ok(officialPrintCenter.includes('function refreshDateOptions(') &&
  officialPrintCenter.includes('function printDatesFromControls('),
  'The official print center must own the real schedule-date filter instead of the removed legacy date controls');
assert.doesNotMatch(html, /function renderPrintGateChecklist\(/,
  'Print gate presentation must not be duplicated in main HTML');
assert.doesNotMatch(html, /function updatePrintCenterSummary\(/,
  'Print center summary must not be duplicated in main HTML');
assert.match(printGates, /function getPrintGateResults\(\)[\s\S]*?return \[\];/,
  'The print gate module must return no blocking conditions for any report');
assert.match(distributionManager, /اعتماد توزيع يدوي/,
  'A complete manually assigned schedule must be accepted without an automatic allocation run');
assert.doesNotMatch(printGates, /\b(?:StorageManager|document|window|localStorage|requireExamManageAccess)\b/,
  'The print gate calculator must not access persistence, the DOM, browser storage or authorization');
assert.doesNotMatch(printGates, /\bstate\.[A-Za-z_$][\w$]*\s*=(?!=)/,
  'The print gate calculator must not mutate the supplied application state');
assert.ok(html.includes('function checkPrintAllowed(') && html.includes('function executePrint(') && html.includes('function openPrintCenter('),
  'The main app must retain print execution orchestration without approval gates');
assert.doesNotMatch(html, /function getPrintGateResults\(/,
  'Print gate calculation must not be duplicated in the main HTML');
assert.match(reports, /pageStyle\.textContent\s*=/,
  'Print orientation and margin changes must continue to update the dynamic print stylesheet');
assert.doesNotMatch(html, /function renderPrintArea\(/,
  'The print renderer must not be duplicated in the main HTML');
assert.match(allocation, /const AllocationEngine = \{/,
  'The external allocation module must retain the deterministic allocation engine');
assert.match(allocation, /const isMonitorSeatPinned = \(committee, role\) =>/,
  'Manual committee locks must remain the sole monitor-seat pinning mechanism');
assert.match(allocation, /const lockCandidates = \[\]/,
  'Manual locks must be evaluated as candidates rather than blindly assigned');
assert.match(allocation, /!isBaseEligibleForCommittee\(teacher, committee\)/,
  'A saved manual pin must be retained only while it satisfies all current eligibility rules');
assert.match(allocation, /getRequiredMonitorCount\(committee\) === 2 \? lock\.inv2Id : null/,
  'A second-seat pin must be ignored whenever the current committee policy requires one monitor');
assert.match(allocation, /conflictingLockKeys = new Set\([\s\S]*?uses\.length > 1/,
  'Conflicting same-day manual pins must be released together for a fresh allocation');
assert.match(allocation, /duplicateWithinCommittee/,
  'Duplicate teacher pins within one committee must be discarded before allocation');
assert.match(allocation, /const invalidatedManualPins = \[\]/,
  'Invalid manual pins must be reported rather than silently discarded');
assert.match(allocation, /invalidatedManualPinCount: invalidatedManualPins\.length/,
  'The allocation diagnostics must expose the count of invalidated manual pins');
assert.match(allocation, /reason: 'teacher_not_in_current_roster'|reason: 'ineligible_under_current_policy'|reason: 'same_day_duplicate_manual_pin'/,
  'Manual-pin diagnostics must distinguish removed teachers, changed eligibility and same-day conflicts');
assert.match(distributionManager, /invalidatedPins = proposal\.optimizationDiagnostics\?\.invalidatedManualPins \|\| \[\]/,
  'The proposal UI must read invalidated manual pins from allocator diagnostics');
assert.match(distributionManager, /تثبيتات يدوية استُبعدت وأُعيد توزيع مقاعدها/,
  'The proposal UI must explain when obsolete manual pins were released and replaced');
assert.match(allocation, /const unlocked = committees\.filter\(c => !c\.inv1 \|\| \(getRequiredMonitorCount\(c\) === 2 && !c\.inv2\)\)/,
  'Every unpinned policy-required committee seat must remain available to the allocator');
assert.doesNotMatch(allocation, /temporalFrozenDates|isTemporallyFrozen|frozenIds/,
  'Schedule-specific date freezing must not remain inside the allocation algorithm');
assert.match(allocation, /runStrategy\(baseCommittees, allTeachers, releaseMap, sortMode, sharedGroups = \[\]\)/,
  'The allocation engine must retain its strategy entry point');
assert.match(html, /function runDistribution\(/,
  'The persistence and distribution orchestration must remain in the main app');
assert.doesNotMatch(html, /const AllocationEngine = \{/,
  'The AllocationEngine object must not be duplicated in the main HTML');
assert.doesNotMatch(allocation, /function runDistribution\(/,
  'The external allocation module must not absorb the persistence orchestration');
assert.doesNotMatch(allocation, /\bstate(?:\.[A-Za-z_$][\w$]*){1,3}\s*(?:\+\+|--|(?:\+|-|\*|\/)\s*=|=(?!=))/,
  'The extracted allocation engine must not write directly to shared state');

const inlineStyles = [...html.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi)];
assert.equal(inlineStyles.length, 1,
  'Only the dynamic print stylesheet may remain inline');
assert.match(inlineStyles[0][1], /id=["']print-page-style["']/,
  'The dynamic print stylesheet ID must remain available');
assert.match(reports, /getElementById\(['"]print-page-style['"]\)/,
  'The external print engine must retain the dynamic print stylesheet reference');
assert.doesNotMatch(inlineStyles[0][2], /button#btn-exam-refresh#btn-exam-refresh/,
  'Static light-theme header contrast rules must not remain in the dynamic print stylesheet');
assert.match(css, /body\.theme-light button#btn-exam-refresh#btn-exam-refresh[\s\S]*?button#btn-back-school#btn-back-school/,
  'Static light-theme header contrast rules must live in the external stylesheet');

for (const selector of [
  '.exam-command-header',
  '.exam-viewer-card[data-grade-tone="grade9"]',
  '#allocation-policy-overview',
  'body.theme-light #exam-viewer-root',
  '#tab-teachers #teacher-group-overview'
]) {
  assert.ok(css.includes(selector), 'Extracted stylesheet is missing ' + selector);
}
assert.ok(css.length > 100000, 'The extracted CSS payload is unexpectedly small');
assert.match(css, /#exam-distribution-manager[\s\S]*?\.edm-date-grid[\s\S]*?\.edm-committee-table/,
  'The distribution manager must have responsive date-card and committee-table styling');
assert.doesNotMatch(css, /<\/style/i, 'Extracted CSS must not contain an HTML closing style tag');

assert.match(sw, /const CACHE_NAME = ['"]abudujana-app-v\d+['"]/,
  'Service Worker shell cache must use a versioned identifier.');
assert.match(sw, /const RUNTIME_CACHE = ['\"]abudujana-static-v265['\"]/,
  'Exam Control runtime precache must advance when its versioned assets change');
const assetsMatch = sw.match(/const EXAM_CONTROL_ASSETS = \[([\s\S]*?)\];/);
assert.ok(assetsMatch, 'Service Worker must declare dedicated Exam Control precache assets');
assert.ok(assetsMatch[1].includes(stylesheetHref),
  'Service Worker must precache the exact versioned stylesheet URL');
assert.ok(assetsMatch[1].includes(dateUtilsScriptHref),
  'Service Worker must precache the exact versioned date/time utilities URL');
assert.ok(assetsMatch[1].includes(coreScriptHref),
  'Service Worker must precache the exact versioned core script URL');
assert.ok(assetsMatch[1].includes(rulesScriptHref),
  'Service Worker must precache the exact versioned teacher-rules script URL');
assert.ok(assetsMatch[1].includes(viewerScriptHref),
  'Service Worker must precache the exact versioned viewer script URL');
assert.ok(assetsMatch[1].includes(reportsScriptHref),
  'Service Worker must precache the exact versioned reports script URL');
assert.ok(assetsMatch[1].includes("./assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-800-normal.woff2?v=20261218-noto-local-1"),
  'Service Worker must precache the local Noto font noto-sans-arabic-latin-800-normal.woff2?v=20261218-noto-local-1');
assert.ok(assetsMatch[1].includes("./assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-700-normal.woff2?v=20261218-noto-local-1"),
  'Service Worker must precache the local Noto font noto-sans-arabic-latin-700-normal.woff2?v=20261218-noto-local-1');
assert.ok(assetsMatch[1].includes("./assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-600-normal.woff2?v=20261218-noto-local-1"),
  'Service Worker must precache the local Noto font noto-sans-arabic-latin-600-normal.woff2?v=20261218-noto-local-1');
assert.ok(assetsMatch[1].includes("./assets/fonts/noto-sans-arabic/noto-sans-arabic-latin-500-normal.woff2?v=20261218-noto-local-1"),
  'Service Worker must precache the local Noto font noto-sans-arabic-latin-500-normal.woff2?v=20261218-noto-local-1');
assert.ok(assetsMatch[1].includes("./assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-800-normal.woff2?v=20261218-noto-local-1"),
  'Service Worker must precache the local Noto font noto-sans-arabic-arabic-800-normal.woff2?v=20261218-noto-local-1');
assert.ok(assetsMatch[1].includes("./assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-700-normal.woff2?v=20261218-noto-local-1"),
  'Service Worker must precache the local Noto font noto-sans-arabic-arabic-700-normal.woff2?v=20261218-noto-local-1');
assert.ok(assetsMatch[1].includes("./assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-600-normal.woff2?v=20261218-noto-local-1"),
  'Service Worker must precache the local Noto font noto-sans-arabic-arabic-600-normal.woff2?v=20261218-noto-local-1');
assert.ok(assetsMatch[1].includes("./assets/fonts/noto-sans-arabic/noto-sans-arabic-arabic-500-normal.woff2?v=20261218-noto-local-1"),
  'Service Worker must precache the local Noto font noto-sans-arabic-arabic-500-normal.woff2?v=20261218-noto-local-1');
assert.ok(officialPrintCenter.includes("inv2Name:requiredMonitors === 1 ? 'غير مطلوب'"),
  'Signature print rows must label the second monitor as not required for one-seat committees');
assert.doesNotMatch(officialPrintCenter, /fonts\.googleapis\.com|fonts\.gstatic\.com/,
  'The official print center must not depend on an external font CDN');
assert.match(officialPrintCenter, /assets\/fonts\/noto-sans-arabic/,
  'The print CSS must load Noto Sans Arabic from local school assets');
assert.ok(browserTests.includes(': extension === ".woff2" ? "font/woff2"') &&
  browserTests.includes('item.url.includes("/assets/fonts/noto-sans-arabic/")'),
  'The isolated browser must serve WOFF2 fonts with the correct MIME type and capture their requests.');
assert.match(officialPrintCenter, /data-official-grade12-print/ ,
  'The paid Grade 12 monitoring report must remain a separate official print section');
assert.match(officialPrintCenter, /data-official-grade12-print/,
  'The separate Grade 12 print action must remain in the official print center');
assert.match(html, /function executePrint\(mode, dailyDate = null\)[\s\S]*?withOfficialRead\(printCurrentOfficialSnapshot\)/,
  'Legacy daily and Grade 12 print routes must read the official snapshot while a draft is active');
assert.match(html, /function executePrint\(mode, dailyDate = null\)[\s\S]*?renderPrintArea\(officialAssignments, state\.teacherStats, totalHours, mode, dailyDate\)/,
  'The independent Grade 12 report route must render the official assignments without restoring legacy print cards');
assert.match(reports, /mode === 'grade12'[\s\S]*?buildGradePrintSection\('ثاني عشر'/,
  'The standalone Grade 12 print route must not be merged into the three-grade general matrix');
assert.ok(assetsMatch[1].includes(allocationScriptHref),
  'Service Worker must precache the exact versioned allocation script URL');
assert.ok(assetsMatch[1].includes(fairnessScriptHref),
  'Service Worker must precache the exact versioned fairness metrics script URL');
assert.ok(assetsMatch[1].includes(resultsViewScriptHref),
  'Service Worker must precache the exact versioned results view URL');
assert.ok(assetsMatch[1].includes(managementViewScriptHref),
  'Service Worker must precache the exact versioned management view URL');
assert.ok(assetsMatch[1].includes(dialogViewsScriptHref),
  'Service Worker must precache the exact versioned dialog view URL');
assert.ok(assetsMatch[1].includes(dashboardScriptHref),
  'Service Worker must precache the exact versioned dashboard renderer URL');
assert.ok(assetsMatch[1].includes(uiHelpersScriptHref),
  'Service Worker must precache the exact versioned UI feedback helper URL');
assert.ok(assetsMatch[1].includes(cloudScriptHref),
  'Service Worker must precache the exact versioned cloud/session script URL');
assert.ok(assetsMatch[1].includes(printGatesScriptHref),
  'Service Worker must precache the exact versioned print gate calculator URL');
assert.ok(assetsMatch[1].includes(distributionManagerScriptHref),
  'Service Worker must precache the exact versioned distribution manager URL');
assert.ok(assetsMatch[1].includes(movementEngineScriptHref),
  'Service Worker must precache the isolated movement engine for offline operation');
assert.ok(assetsMatch[1].includes(interactiveEditorScriptHref),
  'Service Worker must precache the interactive editor for offline operation');
const floorMonitorEntryIndex = html.indexOf('id="btn-floor-monitor-manager"');
const settingsViewIndex = html.indexOf('id="edm-settings-view"');
const headerStartIndex = html.indexOf('class="exam-command-header-main');
const navigationStartIndex = html.indexOf('class="exam-command-navigation');
assert.ok(floorMonitorEntryIndex > settingsViewIndex &&
  html.includes('id="edm-floor-monitor-settings"') &&
  html.includes('title="مراقبو الدور"') &&
  html.includes('aria-label="إدارة مراقبي الدور"') &&
  html.includes('class="edm-floor-settings-button"') &&
  html.includes('id="modal-floor-monitor-manager"') &&
  html.includes('src="' + floorMonitorManagerScriptHref + '"') &&
  headerStartIndex >= 0 && navigationStartIndex > headerStartIndex &&
  !html.slice(headerStartIndex,navigationStartIndex).includes('id="btn-floor-monitor-manager"'),
  'The floor-monitor entry must live in unified distribution settings, outside the page header, while preserving its original modal and script');
assert.match(html, /id="btn-print-menu" type="button" aria-haspopup="dialog"/,
  'The print center button must retain valid dialog semantics');
assert.ok(assetsMatch[1].includes(floorMonitorManagerScriptHref),
  'Service Worker must precache the independent floor-monitor manager');
const floorManagerContextStart = distributionManager.indexOf('function getIndependentFloorMonitorContext(');
const floorManagerContextEnd = distributionManager.indexOf('async function saveIndependentFloorMonitorSelection', floorManagerContextStart);
const floorManagerContextSource = distributionManager.slice(floorManagerContextStart, floorManagerContextEnd);
assert.ok(floorManagerContextSource.includes('const canOpen = examCloudAccess?.canManage === true') &&
  floorManagerContextSource.includes('editable: canOpen && !EXAM_COMMITTEES_VIEWER_MODE && !floorMonitorLedgerSaving') &&
  floorManagerContextSource.includes('options.signaturePreviewValidation === true') &&
  floorManagerContextSource.includes('isExamDailySignaturePreviewApproval()') &&
  !floorManagerContextSource.includes('requireDraftEditWorkspaceAccess'),
  'The general administrator can open and edit the independent floor-monitor register without starting a distribution workspace');
const distributionTriggerStart = distributionManager.indexOf('async function handleDistributionTrigger');
const distributionTriggerEnd = distributionManager.indexOf("document.addEventListener('click'", distributionTriggerStart);
const distributionTrigger = distributionManager.slice(distributionTriggerStart, distributionTriggerEnd);
assert.ok(distributionTrigger.includes('openManager();') &&
  distributionTrigger.includes("await workspace.begin('new')") &&
  distributionTrigger.includes('window.refreshExamDistributionManager?.()') &&
  !distributionTrigger.includes('runAutoAllocation(') &&
  html.includes('id="exam-workspace-new" class="edm-workspace-action edm-action-primary hidden"') &&
  html.includes('id="exam-workspace-edit"') &&
  html.includes('id="exam-workspace-resume"') &&
  !html.includes('id="exam-workspace-resume-edit"') &&
  html.includes('switchExamDistributionWorkspace(\'edit\')') &&
  html.includes('edm-workspace-action-list') &&
  html.includes("editButton.textContent = 'تعديل التشكيلة الرسمية'") &&
  html.includes('id="edm-auto-run"') &&
  distributionManager.includes("byId('edm-auto-run')?.addEventListener('click', runAutoAllocation)") &&
  css.includes('#edm-auto-run') &&
  !/\.edm-workspace-actions[\s\S]{0,260}#exam-workspace-new[\s\S]{0,100}display:\s*none/i.test(css) &&
  html.includes('id="exam-workspace-new"') &&
  html.includes("toggle('edm-auto-run', mode === 'new' && !state.pendingDistributionProposal)"),
  'The primary action only opens the distribution manager; allocation is explicit and official/draft editing stays distinct');
assert.ok(!html.includes('id="exam-workspace-discard"') &&
  !html.includes('discard: discardExamDistributionWorkspace'),
  'Draft cancellation must not be exposed as a visible control or public workspace API');
assert.ok(html.includes('function requireExamScheduleWorkspace()') &&
  html.includes('if (!isExamScheduleWorkspaceEditable())') &&
  html.includes('schedule-workspace-notice'),
  'Schedule mutations are blocked with an explicit workspace notice while the official snapshot is read-only');
assert.ok(managementView.includes('scheduleWorkspaceEditable') &&
  managementView.includes('button:not([data-schedule-stage])') &&
  managementView.includes('control.disabled = true'),
  'Dynamically rendered schedule controls are disabled until a draft workspace is active');
assert.ok(floorMonitorManager.includes('حفظ الفترة مستقلاً') &&
  floorMonitorManager.includes('سجل مراقبي الدور مستقل عن مسودة التشكيلة') &&
  !floorMonitorManager.includes('data-fm-resume-draft') &&
  !floorMonitorManager.includes('استئناف مسودة التعديل المحفوظة'),
  'Floor-monitor management saves the independent roster immediately without a draft-resume or distribution-approval step');
assert.ok(floorMonitorManager.includes('getContext') &&
  floorMonitorManager.includes('resolveLegacySelection') &&
  floorMonitorManager.includes('سجلات مراقبي الدور القديمة'),
  'The manager must provide unrestricted subject selection and a legacy-record review panel');
const floorConflictSource = distributionManager.match(/function floorMonitorConflict\([\s\S]*?\n  }/);
assert.ok(floorConflictSource &&
  !floorConflictSource[0].includes('isSubjectConflict') &&
  !distributionManager.includes('يُستبعد معلمو مادة الاختبار من الفترة نفسها') &&
  distributionManager.includes('لا يُشترط توافق تخصص المعلم مع مادة الاختبار'),
  'Floor-monitor eligibility must not apply committee subject conflicts or subject-based exclusions');
assert.ok(officialPrintCenter.includes('floorSource.filter(function (item) {') &&
  officialPrintCenter.includes("return item && dateKey(item.date) === date;") &&
  officialPrintCenter.includes('targetPeriod.names.push(val(person.name))'),
  'Every official floor-monitor assignment, including a manual name, must be added to the regular WhatsApp period roster without a marker');
assert.ok(officialPrintCenter.includes('manualFloorDots.add(personKey(teacher) + \'|\' + date)') &&
  officialPrintCenter.includes('floorCell(teacher, date, band)') &&
  officialPrintCenter.includes('om-floor-indicator'),
  'A matched floor-monitor assignment must mark only the existing narrow floor-monitor cell on the teacher row');

const floorApprovalSource = html.match(/function getFloorMonitorApprovalViolations\([\s\S]*?\n    function getInteractiveAssignmentApprovalViolations/);
assert.ok(floorApprovalSource && !floorApprovalSource[0].includes('isSubjectConflict'),
  'Official edit approval must never apply a subject conflict to a floor monitor');

assert.ok(reports.includes("String(item.displayName ||") &&
  reports.includes("floorRoster.find(teacher => String(teacher.id) === String(item.teacherId))"),
  'The WhatsApp daily roster must include manually entered external floor-monitor names');
assert.ok(distributionManager.includes('window.ExamFloorMonitorManagerAPI') &&
  distributionManager.includes('subjectKey') &&
  floorSaveSource.includes('window.ExamControlCloud.saveFloorMonitorAssignments') &&
  !floorSaveSource.includes('persistDutyEditAtomically'),
  'Subject-based floor-monitor changes must use the independent cloud ledger, not the distribution approval path');
assert.match(sw, /const examControlAssetPrecache = \(async \(\) => \{[\s\S]*?caches\.open\(RUNTIME_CACHE\)[\s\S]*?cacheMissingAssets\(cache, EXAM_CONTROL_ASSETS\)/,
  'Exam Control assets must be added to the runtime cache only when missing');


assert.match(html, /function isOnlyScheduleDateChanged\(/,
  'Date-only schedule edits must be detected separately from exam content or settings changes');
assert.match(html, /async function applyDateOnlyScheduleChange\(/,
  'A date-only schedule edit must use its dedicated no-reallocation transfer path');
assert.match(html, /const savedByUid = new Map\(previousAssignments\.map\(item => \[item\.uid, item\]\)\)/,
  'The date-only transfer must retain monitor assignments by stable committee UID');
assert.match(html, /const oldPeriodGroups = getExamPeriodGroups\(previousCommittees\)/,
  'Date-only transfers must resolve the actual old exam period group');
assert.match(html, /migratedFloorAssignments[\s\S]*?state\.floorMonitorAssignments = migratedFloorAssignments/,
  'Date-only transfers must preserve manually assigned floor monitors with the moved period');
assert.match(html, /const inferredSubjectKey = assignment\.subjectKey[\s\S]*?periodSubjects\.length === 1[\s\S]*?subjectKey:inferredSubjectKey/,
  'A date-only move must attach the single unambiguous subject key to a legacy floor-monitor row without guessing in multi-subject periods');
assert.match(edge, /const suppliedFloorLedger = principal\.isGeneralAdmin[\s\S]*?attachIndependentFloorMonitorLedger\(\s*withIndependentReserve,\s*floorLedgerForSave/,
  'A general-admin date-only save may migrate the root-level floor ledger under the same server revision check while other roles retain the server ledger');
assert.doesNotMatch(html, /temporalFrozenDates|isExamScheduleDateTemporallyFrozen|isExamCommitteeTemporallyFrozen|examEmergency/,
  'The schedule editor must not retain emergency date-freeze behavior');
assert.doesNotMatch(distributionManager, /temporalFrozenDates|isExamScheduleDateTemporallyFrozen|summary\.frozen/,
  'Manual distribution must not disable dates or committees through the removed schedule freeze system');
assert.match(css, /body:not\(\.theme-light\) \.exam-viewer-summary-card[\s\S]*?background:rgba\(17,25,40,\.96\)/,
  'New viewer summary cards must have an explicit high-contrast dark theme');
assert.match(css, /body:not\(\.theme-light\) \.exam-viewer-observer-chip[\s\S]*?background:#172235/,
  'Observer name chips must remain readable in dark mode');
assert.match(css, /body:not\(\.theme-light\) \.exam-results-actionbar[\s\S]*?color:#e2e8f0/,
  'Fairness summary indicators must retain readable dark-mode text and surfaces');


assert.match(allocation, /Pass 5 \(final 2-Opt-style \/ Pass 3B local refinement\)/,
  'The final local-search pass must remain in the allocation engine after the existing fairness passes');
assert.match(allocation, /hourDelta[\s\S]*?afternoonDelta[\s\S]*?nextDayEndSpread/,
  'Pass 3B must score hours, afternoon load and day-span balance together');
assert.match(allocation, /!lowRole \|\| isMonitorSeatPinned\(cLow, lowRole\)/,
  'Pass 3B must not exchange the exact manually pinned seat on the lower-workload teacher');
assert.match(allocation, /!highRole \|\| isMonitorSeatPinned\(cHigh, highRole\)/,
  'Pass 3B must not exchange the exact manually pinned seat on the higher-workload teacher');
assert.match(allocation, /const acceptedMonitorSeatPins = new Set\(\)/,
  'Only pins accepted by the current eligibility pass may protect a monitor seat');
assert.match(allocation, /acceptedMonitorSeatPins\.add\(monitorSeatPinKey\(committee, role, teacher\.id\)\)/,
  'Accepted manual pins must be recorded explicitly after current eligibility and same-day conflict checks');
assert.match(allocation, /acceptedMonitorSeatPins\.has\(monitorSeatPinKey\(committee, role, committee\[role\]\.id\)\)/,
  'Fairness passes must not treat stale raw locks as active pins merely because the allocator chose the same teacher');
assert.doesNotMatch(allocation, /isTemporallyFrozen|temporalFrozenDates|frozenIds/,
  'The allocator must not freeze any committee solely because of its exam date');
const refinementStart = allocation.indexOf('Pass 5 (final 2-Opt-style / Pass 3B local refinement)');
const refinementEnd = allocation.indexOf('// Final nationality repair', refinementStart);
const refinementSource = allocation.slice(refinementStart, refinementEnd);
assert.ok(refinementStart >= 0 && refinementEnd > refinementStart &&
  !/standbyEligibleByPeriod|minimumStandbyToPreserve|standbyCountByPeriod/.test(refinementSource),
  'Final fairness refinement must optimize core committee seats without making optional reserve coverage a required seat');
assert.doesNotMatch(rules, /buildStandbyPlan|requiredStandby|standbyShortages/,
  'The exam rules must not define a duplicate reserve allocator or independent reserve quota.');
assert.match(rules, /window\.ExamDistributionEngine\?\.StandbyAllocator/,
  'Critical-day reserve coverage must reuse the shared public standby planner instead of a second allocator.');
assert.match(html, /const minimumDailyMonitorStaff = Math\.max\(0,[\s\S]*?Number\(item\.minimumTeachers \?\? item\.requiredSeats \?\? 0\)/);
assert.doesNotMatch(html, /const minimumDailyStaff = dailyRequirement\.peak/,
  'The automatic distribution precheck must not include the optional reserve target in monitor-seat capacity');
assert.match(dashboard, /const minimumDailyMonitorStaff = Math\.max\(0,[\s\S]*?Number\(item\.minimumTeachers \?\? item\.requiredSeats \?\? 0\)/,
  'The dashboard must distinguish monitor-seat shortages from reserve shortages');
const releaseDecisionStart = distributionManager.indexOf('async function saveGradingReleaseDecision(');
const releaseDecisionEnd = distributionManager.indexOf('function renderProposalNotice()', releaseDecisionStart);
const releaseDecisionSource = distributionManager.slice(releaseDecisionStart, releaseDecisionEnd);
assert.ok(releaseDecisionStart >= 0 && releaseDecisionEnd > releaseDecisionStart &&
  !releaseDecisionSource.includes('saving = true;') &&
  !releaseDecisionSource.includes('saving = false;') &&
  releaseDecisionSource.includes('await flushExamCloudSave()'),
  'Individual correction-release decisions must let newer local snapshots queue while the cloud writer serializes revisions');
assert.match(css, /body:not\(\.theme-light\) \.stage-switch-btn\[data-stage="grade10"\][\s\S]*?background:#1E3A8A[\s\S]*?color:#DBEAFE/,
  'Grade switch controls must have a readable blue treatment in dark mode');
assert.match(css, /body:not\(\.theme-light\) #tab-stage button\[data-grade-tone="grade11"\][\s\S]*?background:#78350F[\s\S]*?border-color:#FBBF24[\s\S]*?color:#FEF3C7/,
  'Grade 11 committee controls must retain readable amber/bronze contrast in dark mode');


assert.match(allocation, /const dayCountCounts = countValues\(list\.map\(t => t\.daysSet\.size\)\)/,
  'Pass 3B must measure each teacher\'s number of distinct duty days');
assert.ok(allocation.includes('nextDayCountSpread > currentDayCountSpread'),
  'Pass 3B must never worsen the distinct-day duty spread, including from zero to one');
assert.ok(!allocation.includes('(nextDayCountSpread > 1 && nextDayCountSpread >= currentDayCountSpread)'),
  'Pass 3B must not retain the permissive one-day spread exception');
assert.match(allocation, /dayCountDelta = nextLowDayCount[\s\S]*?dayCountDelta \* 0\.15/,
  'Pass 3B must include distinct-day fairness in its local-search objective');


assert.match(html, /function isOnlyScheduleDateChanged\(/,
  'Ordinary schedule editing must distinguish date-only changes from all other modifications');


assert.match(resultsView, /renderTeacherExtremes\('results-top-hours'/,
  'The results view must show the actual three highest teacher workloads by hours');
assert.match(resultsView, /renderTeacherExtremes\('results-bottom-hours'/,
  'The results view must show the actual three lowest teacher workloads by hours, including zero-duty teachers');
assert.match(resultsView, /renderTeacherExtremes\('results-top-days'/,
  'The results view must show the actual three highest teacher workloads by duty days');
assert.match(resultsView, /renderTeacherExtremes\('results-bottom-days'/,
  'The results view must show the actual three lowest teacher workloads by duty days');
assert.match(css, /body\.theme-light #results-fairness-extremes h4\.text-rose-200\{color:#9F1239/,
  'The rose workload heading must have readable light-theme contrast');
assert.match(css, /body\.theme-light #results-fairness-extremes h4\.text-blue-200\{color:#1D4ED8/,
  'The blue workload heading must have readable light-theme contrast');


assert.match(html, /function markDistributionDirty\(reason\)[\s\S]*?state\.lastOptimizationDiagnostics = null[\s\S]*?state\.distributionDirty = true/,
  'Any teacher or schedule edit must invalidate stale Pass 3B diagnostics');
assert.match(resultsView, /optimizationNote\.textContent = state\.distributionDirty[\s\S]*?تغيّرت بيانات التوزيع[\s\S]*?diagnostic/,
  'The results panel must not present stale optimization details while the schedule is dirty');

const gradingReleaseNavStart = html.indexOf("document.querySelectorAll('.nav-tab').forEach(btn => btn.addEventListener('click'");
const gradingReleaseNavEnd = html.indexOf("document.getElementById('btn-back-school')", gradingReleaseNavStart);
const gradingReleaseNav = html.slice(gradingReleaseNavStart, gradingReleaseNavEnd);
assert.ok(html.includes('let deferredReleaseOptimizationPending = false;') &&
  html.includes('deferredReleaseOptimizationPending = options.skipReleaseOptimization === true;') &&
  gradingReleaseNavStart >= 0 && gradingReleaseNavEnd > gradingReleaseNavStart &&
  gradingReleaseNav.includes('if (deferredReleaseOptimizationPending) recomputeDerivedState();') &&
  gradingReleaseNav.indexOf('recomputeDerivedState()') < gradingReleaseNav.indexOf('refreshExamGradingReleaseControls'),
  'Opening the correction-release panel must run the deferred recommendation optimization once before rendering its rows');


assert.equal(html.split('exam-command-print-center.js').length - 1, 1,
  'Exam Control must load exactly one shared official print-center module');
assert.ok(html.includes('src="' + specialCommitteeScriptHref + '"') &&
  html.indexOf(distributionManagerScriptHref) < html.indexOf(specialCommitteeScriptHref) &&
  html.indexOf(specialCommitteeScriptHref) < html.indexOf(officialPrintCenterScriptHref),
  'The independent special-committee engine must load after the distribution manager and before the official print center');
assert.ok(html.includes('src="' + officialPrintCenterScriptHref + '"'),
  'The official print center must use its versioned same-origin asset URL');
assert.ok(html.indexOf(printGatesScriptHref) < html.indexOf(officialPrintCenterScriptHref),
  'The official print center must load after the existing print approval gates');
assert.ok(sw.includes(specialCommitteeScriptHref),
  'The Service Worker must precache the special-committee engine for offline and mobile use');
assert.ok(sw.includes(officialPrintCenterScriptHref),
  'The Service Worker must precache the official print center');
assert.ok(officialPrintCenter.includes("function downloadOfficialPdfInPopup(popup, kind, dates, autoClose, downloadButton)") &&
  officialPrintCenter.includes("engine = popup && popup.html2pdf") &&
  officialPrintCenter.includes("sameDocument:printableRoot.ownerDocument === doc") &&
  officialPrintCenter.includes("engine().set(options).from(printableRoot).outputPdf('blob')") &&
  officialPrintCenter.includes("format:'a4'") &&
  officialPrintCenter.includes("link.download = officialPdfFilename(kind,dates)") &&
  !officialPrintCenter.includes("var frame = existingFrame") &&
  !officialPrintCenter.includes("frame.srcdoc = frameSource"),
  'Official PDF download must render the same visible standalone report snapshot using the local PDF engine without a secondary hidden iframe');
assert.ok(officialPrintCenter.includes("function previewOfficialFromSnapshot(kind)") &&
  officialPrintCenter.includes("return previewOfficialPopupFromSnapshot(kind);") &&
  officialPrintCenter.includes("root.open('', '_blank')") &&
  officialPrintCenter.includes("popup.document.write(source)") &&
  officialPrintCenter.includes('id="official-preview-toolbar"') &&
  officialPrintCenter.includes('id="official-preview-download"') &&
  officialPrintCenter.includes("function fitPopupPreview()") &&
  officialPrintCenter.includes("mode:'independent-popup'"),
  'Preview must open a standalone HTML popup with its own toolbar and responsive A4 scaling');
assert.ok(officialPrintCenter.includes('function officialDocumentTitle(kind)') &&
  officialPrintCenter.includes("'جداول الاختبارات لجميع اللجان'") &&
  officialPrintCenter.includes("'كشف المراقبة اليومي'") &&
  officialPrintCenter.includes("'كشف رصد ساعات المراقبة الفعلية'") &&
  officialPrintCenter.includes("'كشف تفريغ المواد للتصحيح'"),
  'Each generated PDF must use the title and filename belonging to its official report type');
assert.ok(!/root\\.print\\(\\)/.test(officialPrintCenter),
  'The official print center must never print the full control-room document');
assert.ok(officialPrintCenter.includes('function timetableModel('),
  'Committee timetable must be built from live committee records');
assert.ok(officialPrintCenter.includes('function matrixModel(') &&
  officialPrintCenter.includes('state.floorMonitorAssignments') &&
  officialPrintCenter.includes('activeFloorPeriodKeys.has(date + \'|\' + val(assignment.periodId))') &&
  officialPrintCenter.includes('duty.floorMonitor = true') &&
  officialPrintCenter.includes('gradeOrder = {grade9:9,grade10:10,grade11:11,grade12:12}') &&
  !officialPrintCenter.includes('standbyPeriods(date,scope).forEach'),
  'Monitor matrix must use saved assignments for all grades and independent persisted floor-monitor records, never reserve pools');
assert.ok(officialPrintCenter.includes('function signatureModel(') &&
  officialPrintCenter.includes('getRequiredMonitorCount(x)') &&
  officialPrintCenter.includes("var rowClass = hasSecondMonitor ? 'split-row' : 'sig-single-row';") &&
  officialPrintCenter.includes("var rowClass = hasSecondMonitor ? 'split-row' : 'sig-single-row sig-single-signature';") &&
  officialPrintCenter.includes('min-height:var(--sig-row-height,14.3mm)!important;'),
  'Daily signature report must give one-monitor committees a full-height name and matching signature cell while keeping two-monitor rows paired');
assert.ok(officialPrintCenter.includes('function canPrintSignatureDates(dates)') &&
  officialPrintCenter.includes('Array.isArray(dates) && dates.length > 0') &&
  officialPrintCenter.includes('dateParts(date)') &&
  !officialPrintCenter.includes("checkPrintAllowed('daily-comprehensive',[date])"),
  'Daily signature report must validate real exam dates without inheriting the legacy readiness gate');
assert.ok(officialPrintCenter.includes(".header-right{width:30%;font-size:9.5pt;line-height:1.3;white-space:nowrap;}") &&
  officialPrintCenter.includes(".header-left{width:23%;}"),
  'Official school and administration header blocks must remain on clean, readable lines without breaking the school grade label');
assert.ok(officialPrintCenter.includes('Times New Roman'),
  'Formal print documents must use Times New Roman');
assert.ok(officialPrintCenter.includes('الصف الثاني عشر (مستقل)'),
  'Grade 12 must be presented as a separate print section');
assert.ok(officialPrintCenter.includes('المراقب الأول:') && officialPrintCenter.includes('المراقب الثاني:'),
  'Each signature row must pair two monitor names with two signing lines');
const dailySignaturePageSource = officialPrintCenter.slice(
  officialPrintCenter.indexOf('function signaturePages('),
  officialPrintCenter.indexOf('  // Kept as a no-op compatibility hook;')
);
assert.ok(dailySignaturePageSource.length > 0 &&
  !dailySignaturePageSource.includes('مسؤول الكنترول') &&
  !dailySignaturePageSource.includes('رئيس لجنة الكنترول') &&
  !dailySignaturePageSource.includes('مدير المدرسة') &&
  !dailySignaturePageSource.includes('class="os-approvals"'),
  'Daily signature sheet must not append approval boxes or unrelated signatories');
const signatureFloorSource = officialPrintCenter.slice(
  officialPrintCenter.indexOf('function signaturePages('),
  officialPrintCenter.indexOf('function signatureHtml(')
);
assert.ok(signatureFloorSource.includes('var floorItems = model.floorMonitors.filter') &&
  signatureFloorSource.includes('floorSectionHtml(pageFloors,pageFloorHeights)') &&
  officialPrintCenter.includes('state.floorMonitorAssignments') &&
  !signatureFloorSource.includes('standbyPeriods(date,scope).forEach'),
  'Daily signature sheet must include only the saved independent floor-monitor assignments, not the legacy reserve pool');
assert.ok(html.includes('const activePeriods = new Set();') &&
  (html.match(/const periodValue = getExamPeriodId\(exam\);/g) || []).length >= 2 &&
  html.includes('isActiveRosterDuty && seenActiveTeacherDays.has(teacherDay)') &&
  html.includes('if (isActiveRosterDuty) seenActiveTeacherDays.add(teacherDay);') &&
  payloadValidation.includes('Number.isFinite(startMin) ? "start-" + startMin') &&
  payloadValidation.includes('const isActiveRosterDuty = isActivePeriod && rosterIds.has(item.teacherId)'),
  'Backup restore and server payload validation must preserve removed-period and removed-teacher records while enforcing active roster duty limits');
assert.ok(html.includes('Preserve removed-period records for review.') &&
  html.includes('Legacy manual pins are migrated even when their old period is no') &&
  html.includes('const existingActiveFloorDays = new Set(state.floorMonitorAssignments') &&
  html.includes("legacyDirectoryIds.has(String(item.teacherId || ''))") &&
  html.includes('const isActiveRosterDuty = activeFloorPeriods.has(date + \'|\' + periodId) && legacyDirectoryIds.has(teacherId)') &&
  html.includes('if (isActiveRosterDuty) existingActiveFloorDays.add(teacherDayKey);'),
  'Backup restore and legacy migration must preserve orphaned records without allowing them to suppress an active legacy duty');
assert.doesNotMatch(examControlIntegration, /createHomePrintCenterButton|ensureHomePrintCenterButton|examControlHomePrintCenter|openExamControl\(['"]viewer['"]\s*,\s*true\)/,
  'The main dashboard must not inject a standalone print-center shortcut');
assert.ok(examControlIntegration.includes("const HOME_CARD_ID = 'examControlDashboardCard'") &&
  examControlIntegration.includes("title: 'الاختبارات النهائية'"),
  'The gated final-exams entry must remain on the main dashboard');
assert.ok(html.includes('id="btn-print-menu"') && html.includes('مركز الطباعة'),
  'The shared print center must remain available inside the final-exams and control page');
assert.doesNotMatch(html, /data-print-action=|data-print-mode=|print-center-card|الكشف اليومي الشامل|بطاقات أبواب اللجان/,
  'The legacy card-based print center and its old print actions must be removed from the shared modal');
assert.ok(html.includes('function openPrintCenter()') &&
  html.includes("typeof printCenter.openCenter !== 'function'") &&
  html.includes('return printCenter.openCenter()') &&
  !html.includes('executePrintForSelectedDates') &&
  officialPrintCenter.includes('openCenter:function () { return openSharedCenter(false); }') &&
  officialPrintCenter.includes('openSharedCenter(true);') &&
  officialPrintCenter.includes('return false;') &&
  officialPrintCenter.includes('return !!modal && !modal.classList.contains(\'hidden\');'),
  'The admin print-center entry must use the shared authorization gate without legacy routes');
assert.ok(officialPrintCenter.includes('openPrintCenter') && officialPrintCenter.includes('URLSearchParams'),
  'The print center must remain available through its authorized in-page entry');
assert.doesNotMatch(homeHtml, /examControlHomePrintCenter/,
  'The home page must not contain a separate print-center shortcut');
assert.ok(homeHtml.includes('exam-control-integration.js?v=20261231-exam-perf-1'),
  'The home page must load the updated access-controlled exam integration');
assert.ok(sw.includes("'./exam-control-integration.js?v=20261231-exam-perf-1'"),
  'The Service Worker app shell must precache the updated home integration');
assert.doesNotMatch(html + sw, /exam-command-general-reports|ExamGeneralReports/,
  'Retired general reports must not be loaded by Exam Control or precached offline');
assert.match(sw, /const CACHE_NAME = ['"]abudujana-app-v\d+['"]/,
  'The Service Worker shell cache must use a versioned identifier for the current asset release.');


assert.ok(officialPrintCenter.includes('function comprehensiveReportHtml(dateFilter)') &&
  officialPrintCenter.includes('model.floorMonitors.length') &&
  officialPrintCenter.includes('مراقبو الدور — تعيين يدوي') &&
  officialPrintCenter.includes('صفحة ') &&
  !officialPrintCenter.includes('comprehensiveStandby') && officialPrintCenter.includes('model.reserveTeachers') && officialPrintCenter.includes('supportHtml'),
  'The comprehensive report must show saved floor monitors and reserves, separately by scope, and paginate the output');
assert.ok(officialPrintCenter.includes("if (kind === 'comprehensive') return comprehensiveReportHtml(dates);") &&
  officialPrintCenter.includes("function printOfficialFromSnapshot(kind, snapshotDates, snapshotHtml)") &&
  officialPrintCenter.includes("snapshotHtml : signatureDraft ? signatureDraftHtml(signatureDraft.sheets) : officialReportHtmlForKind(kind, dates);") &&
  officialPrintCenter.includes('data-official-preview-kind="comprehensive"') &&
  officialPrintCenter.includes('data-official-print-kind="comprehensive"') &&
  officialPrintCenter.includes("comprehensive: 'الكشف الشامل للجان والمراقبين (9–12)'"),
  'The comprehensive grades 9–12 report must flow through the shared report builder for its preview and PDF download actions');
assert.ok(officialPrintCenter.includes('function hoursModel('),
  'Actual monitoring hours must use saved committee assignments');
const hoursModelStart = officialPrintCenter.indexOf('function hoursModel(');
const hoursModelEnd = officialPrintCenter.indexOf('function hoursHtml(', hoursModelStart);
const hoursModelSource = officialPrintCenter.slice(hoursModelStart, hoursModelEnd);
assert.ok(hoursModelSource.includes('var externalFloorName = val(assignment && assignment.displayName)') &&
  hoursModelSource.includes("teacherId.indexOf('manual-floor:') === 0") &&
  hoursModelSource.includes('assignment.manualOnly === true') &&
  !hoursModelSource.includes("id:'manual-floor:' + String(assignment.displayName"),
  'External floor-monitor names must never enter the teacher workload or hours roster after backup hydration');
assert.ok(officialPrintCenter.includes('function summaryModel('),
  'The grade and period summary must use active timetable records');
assert.ok(officialPrintCenter.includes('ساعات المراقبة (9–11)') &&
  officialPrintCenter.includes('مراقبة الثاني عشر') &&
  !officialPrintCenter.includes('ساعات الثاني عشر المدفوعة') &&
  !officialPrintCenter.includes('الدبلوم العام') &&
  officialPrintCenter.includes('إجمالي الساعات') &&
  officialPrintCenter.includes('<th class="oh-days-head">أيام المراقبة</th>') &&
  !officialPrintCenter.includes('أيام المراقبة (تواريخ فريدة)') &&
  officialPrintCenter.includes("var grade12Mark = hasGrade12Duty ? '✓' : '–';") &&
  officialPrintCenter.includes('class="oh-grade12-mark ') &&
  officialPrintCenter.includes('classCode:printClassLabel(record)') &&
  officialPrintCenter.includes('reportDuration(entry.duration)') &&
  !officialPrintCenter.includes('var durationLabel = duty.hasUnknownDuration') &&
  officialPrintCenter.includes('coreMinutes + grade12Minutes') &&
  officialPrintCenter.includes('return b.actualMinutes-a.actualMinutes') &&
  officialPrintCenter.includes('الفترة الثانية') && officialPrintCenter.includes('rowspan='),
  'The workload report must show the new Grade 12 yes/no mark, readable per-duty durations and combined descending total while the schedule summary retains period two and merged day cells');
assert.ok(officialPrintCenter.includes('data-official-print-kind="hours"') &&
  officialPrintCenter.includes('data-official-print-kind="summary"'),
  'Both added reports must be selectable in the shared print center');
assert.ok(officialPrintCenter.includes('function computeColumnWidthsMm(dayCount)') &&
  officialPrintCenter.includes('dayCount === 9 ? 3.75') &&
  officialPrintCenter.includes('function normalizeArabicName(name)') &&
  officialPrintCenter.includes('var pages = [model.roster.slice(0, 20)]') &&
  officialPrintCenter.includes('pageOffset += 22') &&
  officialPrintCenter.includes('width:287.95mm!important') &&
  officialPrintCenter.includes('class="om-matrix-table om-reference-table"') &&
  officialPrintCenter.includes('class="om-index-head" rowspan="2">#</th>') &&
  officialPrintCenter.includes('class="om-teacher-head" rowspan="2">اسم المعلم</th>') &&
  officialPrintCenter.includes('class="day-head om-day-head ') &&
  officialPrintCenter.includes('class="stage-subhead floor-subhead om-floor-head" title="مراقب الدور / الاحتياط">د/ح</th>') &&
  officialPrintCenter.includes("gradeCell(teacher, date, 'grade12', band)") &&
  officialPrintCenter.includes("floorCell(teacher, date, band)") &&
  officialPrintCenter.includes('background:#FEF3C7!important') &&
  officialPrintCenter.includes('background:#DCFCE7!important') &&
  officialPrintCenter.includes('background:#E0E7FF!important') &&
  officialPrintCenter.includes('background:#FFF1F2!important') &&
  officialPrintCenter.includes('7.35mm!important') &&
  officialPrintCenter.includes('7.9mm!important') &&
  officialPrintCenter.includes("if (kind === 'matrix') return '4.5mm';"),
  'The reference matrix must use 287.95mm A4 width, five columns per day, first sheet 20 teachers and next sheets 22, exact color bands and 4.5mm margins');
assert.ok(officialPrintCenter.includes('.op-table thead') &&
  officialPrintCenter.includes(".om-matrix-table tbody tr{break-inside:avoid;page-break-inside:avoid;}"),
  'The committee timetable and teacher matrix must repeat headers and keep rows intact across printed pages');
assert.ok(officialPrintCenter.includes('function isAuthenticatedViewer()') &&
  officialPrintCenter.includes('|| isAuthenticatedViewer()'),
  'Authenticated read-only viewers must be able to open the shared print center');
assert.ok(officialPrintCenter.includes('function accessGate(kind)') &&
  officialPrintCenter.includes('state.isDemoMode === true') &&
  officialPrintCenter.includes('EXAM_CONTROL_IS_PREVIEW') &&
  officialPrintCenter.includes('examCloudPendingPayload'),
  'Every official print action must pass the authenticated, non-demo, non-preview print authorization gate');
assert.ok(officialPrintCenter.includes('document.body.appendChild(modal)'),
  'The shared print center modal must be lifted outside the hidden admin shell for viewer access');
assert.ok(officialPrintCenter.includes("modal.style.setProperty('display','flex','important')") &&
  officialPrintCenter.includes("modal.style.removeProperty('display')"),
  'Viewer mode must override its body-child display lockdown and reset the override on close/print');
assert.ok(html.includes('function buildGrade12FairAllocationPlan(coreCommittees, grade12Source, roster, releaseMap, coreTeacherStats, sharedGroups = [])') &&
  html.includes('const targetHours = targetValues[q3Index] || 0') &&
  html.includes('const projected = baseHours + Math.max(0, Number(committee.hours) || 0)') &&
  html.includes('const distance = Math.abs(projected - targetHours)') &&
  html.includes('assignedTeacherIds.has(id)') &&
  html.includes('coreByDate.get(date)?.has(id)') &&
  !html.includes('floorMonitorConflictForBalance(teacher, committee)') &&
  html.includes('Grade12Balancer: Object.freeze({ plan: (core, source, roster, releaseMap, coreStats, groups = []) => buildGrade12FairAllocationPlan(core, source, roster, releaseMap, coreStats, groups) })') &&
  html.includes('groupPreferencePenalty') &&
  html.includes('state.sharedMonitoringGroups || []') &&
  html.includes('buildGrade12RebalancePlan()') &&
  html.includes('persistDutyEditAtomically(snapshot)') &&
  !html.includes('isTeacherPinnedAsStandbyOnDate'),
  'Grade 12 paid allocation must balance lower core workloads toward the upper-quartile target, use the shared roster and retain day, subject, floor-monitor and atomic-save safeguards');
const dailySignatureModelSource = officialPrintCenter.slice(
  officialPrintCenter.indexOf('function signatureModel('),
  officialPrintCenter.indexOf('function signatureGradeHtml(')
);
assert.ok(dailySignaturePageSource.includes('function floorSectionHtml(items, heights)') &&
  dailySignaturePageSource.includes('floorSectionHtml(pageFloors,pageFloorHeights)') &&
  dailySignatureModelSource.includes('state.floorMonitorAssignments') &&
  dailySignatureModelSource.includes('floorMonitors.push(item)') &&
  dailySignatureModelSource.includes('sourceIndexes.push(sourceIndex)') &&
  dailySignaturePageSource.includes('var floorOnlyPages = [];'),
  'The daily signature sheet must render saved floor-monitor assignments and add continuation pages when their list grows');
assert.doesNotMatch(officialPrintCenter, /مرجع الاحتساب القياسي/,
  'The official hours sheet must not display internal calculation-reference wording');


assert.ok(officialPrintCenter.includes('function printDatesFromControls(availableDates)') &&
  officialPrintCenter.includes('Array.isArray(availableDates)') &&
  officialPrintCenter.includes('getPrintCenterDateContext().dates') &&
  officialPrintCenter.includes('كل أيام الاختبارات والمراقبة') &&
  officialPrintCenter.includes('يوم واحد محدد') &&
  officialPrintCenter.includes('من تاريخ إلى تاريخ') &&
  officialPrintCenter.includes('official-print-date-from') &&
  officialPrintCenter.includes('official-print-date-to'),
  'All five official forms must share all-days, single-day and date-range controls using the shared official date context');
const printDateContextSource = officialPrintCenter.slice(
  officialPrintCenter.indexOf('function getPrintCenterDateContext()'),
  officialPrintCenter.indexOf('function availableOfficialPrintDates()')
);
assert.ok(printDateContextSource.includes('var recordsByDate = new Map()') &&
  printDateContextSource.includes('var specialByDate = new Map()') &&
  printDateContextSource.includes('var scheduleByDate = new Map()') &&
  officialPrintCenter.includes('recordsByDate.get(date)') &&
  officialPrintCenter.includes('specialByDate.get(date)') &&
  officialPrintCenter.includes('context.scheduleByDate.get(date)') &&
  officialPrintCenter.includes('var selectedDate = dateKey(date)') &&
  officialPrintCenter.includes('whatsappDailyModelFromSnapshot(context.reserveAssignments,context,[selectedDate])'),
  'The print center must index official records by date and build/cache only the selected WhatsApp day rather than rescanning all exam days');
const printCenterHydrationSource = officialPrintCenter.slice(
  officialPrintCenter.indexOf('function schedulePrintCenterHydration()'),
  officialPrintCenter.indexOf('function openSharedCenter(')
);
assert.match(printCenterHydrationSource,
  /requestAnimationFrame\(function\s*\(\)\s*\{[\s\S]*requestAnimationFrame\(function\s*\(\)\s*\{[\s\S]*setTimeout\(prepareDates,\s*0\)/,
  'Opening Print Center must allow a visible modal paint before the scheduled date hydration task.');
assert.match(printCenterHydrationSource, /setTimeout\(prepareDates,\s*32\)/,
  'Browsers without requestAnimationFrame must retain a deferred hydration fallback.');
assert.ok(officialPrintCenter.includes('function paperIsLandscape(kind)') &&
  officialPrintCenter.includes("return kind === 'matrix' || kind === 'hours';") &&
  officialPrintCenter.includes('size:A4 '),
  'Only distribution and supervision-hours forms must print in A4 landscape');
assert.ok(officialPrintCenter.includes('function hasTwoExplicitStagePeriods(date, stage, records)') &&
  officialPrintCenter.includes("['grade9','grade10','grade11','grade12'].forEach(function(stage)") &&
  officialPrintCenter.includes("doublePeriodStageDates.has(committee.date+'|'+committee.stageId)") &&
  officialPrintCenter.includes("duty.grade12.add(periodMark)") &&
  officialPrintCenter.includes('function resolveManualFloorName(rawName)') &&
  officialPrintCenter.includes("matched.status === 'ambiguous'") &&
  officialPrintCenter.includes('id="unmatched-alert"') &&
  officialPrintCenter.includes('om-reference-warning no-print') &&
  officialPrintCenter.includes('data-open-floor-manager') &&
  !officialPrintCenter.slice(officialPrintCenter.indexOf('function matrixHtml('),officialPrintCenter.indexOf('function signatureModel(')).includes('om-grade12-matrix-table') &&
  officialPrintCenter.slice(officialPrintCenter.indexOf('function matrixHtml('),officialPrintCenter.indexOf('function signatureModel(')).includes('om-reserve-indicator'),
  'Grade 12 and saved floor-monitor duties must be integrated by teacher/date; ambiguous manual floor names are not silently duplicated and reserve has a distinct marker rather than a floor dot');
assert.ok(officialPrintCenter.includes('function canPrintSignatureDates(dates)') &&
  (officialPrintCenter.match(/!canPrintSignatureDates\(dates\)/g) || []).length === 5 &&
  officialPrintCenter.includes('function downloadSignatureWord(kind)'),
  'Preview, direct printing and the new Word download must validate every selected signature-sheet date');
assert.ok(officialPrintCenter.includes('function durationMinutes(record)') &&
  officialPrintCenter.includes('function reportDuration(minutes)') &&
  officialPrintCenter.includes('reportDuration(coreMinutes)') &&
  officialPrintCenter.includes('reportDuration(coreMinutes + grade12Minutes)') &&
  officialPrintCenter.includes('coreMinutes + grade12Minutes') &&
  officialPrintCenter.includes("var grade12Mark = hasGrade12Duty ? '✓' : '–';"),
  'Core hours and Grade 12 assignments must be summed in exact minutes, shown in readable Arabic durations and represented by a clear yes/no Grade 12 mark');
assert.ok(officialPrintCenter.includes("var schedulePeriodLabel = typeof getExamPeriodLabel === 'function'") &&
  officialPrintCenter.includes("'الفترة غير محددة في الجدول'"),
  'Auto-timed summary rows must use the schedule period label instead of guessing first or second period');
const actualHoursSource = officialPrintCenter.slice(
  officialPrintCenter.indexOf('function hoursHtml('),
  officialPrintCenter.indexOf('function summaryModel(')
);
assert.ok(officialPrintCenter.includes("code = printClassLabel(x)") &&
  officialPrintCenter.includes("return '11/' + match[1]") &&
  officialPrintCenter.includes("periodNumber:periodNumber(record)") &&
  officialPrintCenter.includes("entry.periodNumber === 2") &&
  officialPrintCenter.includes('class="oh-period-mark"') &&
  officialPrintCenter.includes("hours <= 10 ? hours + ' ساعات' : hours + ' ساعة'") &&
  actualHoursSource.includes("var rows = model.roster.map(function (teacher)") &&
  actualHoursSource.includes('oh-hours-document') &&
  actualHoursSource.includes('oh-report-legend') &&
  actualHoursSource.includes('oh-reserve-day') &&
  !actualHoursSource.includes('توقيع منسق الكنترول') &&
  officialPrintCenter.includes("break-inside:auto!important;page-break-inside:auto!important;") &&
  officialPrintCenter.includes(".oh-page:last-child{break-after:auto"),
  'The hours report must keep source-backed period marks and readable Arabic hour grammar while flowing continuously with one first-page summary and no repeated signatures');
const signatureMarkupStart = officialPrintCenter.indexOf('function signaturePages(');
const signatureMarkupEnd = officialPrintCenter.indexOf('function approvalHtml(', signatureMarkupStart);
const signatureMarkup = officialPrintCenter.slice(signatureMarkupStart, signatureMarkupEnd);
assert.ok(signatureMarkup.includes("<th>رقم اللجنة</th>") &&
  signatureMarkup.includes("<th>أسماء المراقبين</th>") &&
  signatureMarkup.includes('التوقيع') &&
  !signatureMarkup.includes('وقت الاختبار') &&
  !signatureMarkup.includes('وقت الحضور') &&
  !signatureMarkup.includes('ملاحظات') &&
  !signatureMarkup.includes('الشريط التنبيهي'),
  'The daily signature form must omit test times, arrival times, notes and alert strips');
const signatureFloorPageStart = officialPrintCenter.indexOf('function signaturePages(');
const signatureFloorPageEnd = officialPrintCenter.indexOf('function approvalHtml(', signatureFloorPageStart);
const signatureFloorPageSource = officialPrintCenter.slice(signatureFloorPageStart, signatureFloorPageEnd);
const signatureHtmlStart = officialPrintCenter.indexOf('function signatureHtml(');
const signatureHtmlEnd = officialPrintCenter.indexOf('function comprehensiveReportHtml(', signatureHtmlStart);
const signatureHtmlSource = officialPrintCenter.slice(signatureHtmlStart, signatureHtmlEnd);
assert.ok(officialPrintCenter.includes('function signatureGradeHtml(') &&
  officialPrintCenter.includes('function signatureTextLineCount(') &&
  officialPrintCenter.includes('function signatureRowMetrics(') &&
  officialPrintCenter.includes('function signaturePartitionRows(') &&
  officialPrintCenter.includes('var pageCapacityMm = 238;') &&
  officialPrintCenter.includes('feasible[remainingPages - 1][end]') &&
  officialPrintCenter.includes('var selectedEnd = -1;') &&
  officialPrintCenter.includes('var pageBodyCapacityMm = 238;') &&
  officialPrintCenter.includes('data-signature-row-height-mm=') &&
  officialPrintCenter.includes('data-signature-page-count=') &&
  officialPrintCenter.includes('font-family:"Noto Kufi Arabic","Cairo","Noto Sans Arabic",sans-serif!important;') &&
  officialPrintCenter.includes('font-size:12.2pt!important;') &&
  officialPrintCenter.includes('background:#1B365D!important;') &&
  officialPrintCenter.includes('background:#F6F1E6!important;') &&
  officialPrintCenter.includes('background:#F4F6FA!important;') &&
  officialPrintCenter.includes('sig-invigilators{width:34%!important;padding:0!important;text-align:right!important;}') &&
  officialPrintCenter.includes('sig-signatures{width:26%!important;padding:0!important;background-clip:padding-box!important;}') &&
  officialPrintCenter.includes("if (kind === 'signature') return '9mm 10mm';"),
  'Signature sheet must use the Noto navy/gold design and fill pages using measured row-height capacity');
assert.ok(signatureFloorPageSource.includes("if (!rowItems.length && !reserveItems.length && !floorItems.length) return ''") &&
  signatureFloorPageSource.includes('var floorOnlyPages = [];') &&
  signatureFloorPageSource.includes('function floorSectionHtml(items, heights)') &&
  signatureHtmlSource.includes("if (!periods.length && entry.scope !== 'grade12')") &&
  signatureHtmlSource.includes("model.floorMonitors.some(function(item){return val(item.name) && val(item.name)!=='—';})"),
  'Floor monitors must remain printable with no committees and overflow onto additional complete pages when needed');
assert.ok(signatureFloorPageSource.includes('class="floor-duty-title"') &&
  signatureFloorPageSource.includes('class="os-table floor-duty-table reserve-duty-table"') &&
  !signatureFloorPageSource.includes('<th>الفترة</th>') &&
  !signatureFloorPageSource.includes('class="floor-period"') &&
  signatureFloorPageSource.includes('floorSectionHtml(pageFloors,pageFloorHeights)') &&
  officialPrintCenter.includes(".floor-duty-title{display:block!important") &&
  officialPrintCenter.includes(".floor-duty-table{display:table!important"),
  'The daily signature sheet must print floor-monitor names and signatures without period or subject columns');


const matrixModelSource = officialPrintCenter.slice(
  officialPrintCenter.indexOf('function matrixModel('),
  officialPrintCenter.indexOf('function matrixHtml(')
);
const signatureModelSource = officialPrintCenter.slice(
  officialPrintCenter.indexOf('function signatureModel('),
  officialPrintCenter.indexOf('function signaturePages(')
);
const whatsappModelSource = officialPrintCenter.slice(
  officialPrintCenter.indexOf('function whatsappDailyModel('),
  officialPrintCenter.indexOf('function whatsappDailyMessage(')
);
assert.ok(whatsappModelSource.includes("var numberedCommitteePrefix=/^لجنة *(?:رقم *)?[0-9٠-٩۰-۹]+/;") &&
  whatsappModelSource.includes("committeeLabel.replace(numberedCommitteePrefix,'لجنة رقم '+committeeNumber)"),
  'WhatsApp committee labels must always show the committee number explicitly while preserving the class label.');

assert.ok(officialPrintCenter.includes('var floorMonitors = [], floorGroups = new Map()') &&
  matrixModelSource.includes('state.floorMonitorAssignments') &&
  matrixModelSource.includes('duty.floorMonitor = true') &&
  !matrixModelSource.includes('standby') &&
  signatureModelSource.includes('state.floorMonitorAssignments') &&
  signatureModelSource.includes('floorMonitors.push') &&
  !signatureModelSource.includes('standby') &&
  whatsappModelSource.includes('floorSource.filter') &&
  whatsappModelSource.includes('targetPeriod.floorNames.push') &&
  whatsappModelSource.includes('reserveSource.filter') &&
  whatsappModelSource.includes('targetPeriod.names.push(name)') &&
  !whatsappModelSource.includes('standby'),
  'Official matrix and signature keep floor-monitor duties separate while WhatsApp adds reserve names to the matching period roster without labels');

assert.ok(officialPrintCenter.includes('function whatsappDailyDates()') &&
  officialPrintCenter.includes('uniqueDates(Array.isArray(state.examSchedule) ? state.examSchedule : [])') &&
  officialPrintCenter.includes('var reportDates = context && Array.isArray(context.whatsappDates)') &&
  officialPrintCenter.includes(': whatsappDailyDatesFromSnapshot()') &&
  !officialPrintCenter.includes('2026/12/20') &&
  !officialPrintCenter.includes('2026/12/30') &&
  officialPrintCenter.includes("'*📋 كشف مراقبي الاختبارات ليوم ' + titleDay + '*'") &&
  officialPrintCenter.includes("'> 📅 *اليوم:* `' + model.day + '`'") &&
  officialPrintCenter.includes("'> 🗓 *التاريخ:* `' + formattedDate + '`'") &&
  officialPrintCenter.includes("nameIndex + 1) + '. ' + name") &&
  officialPrintCenter.includes("period.floorNames") &&
  officialPrintCenter.includes("period.records.some") &&
  officialPrintCenter.includes("special.inv1Name") &&
  officialPrintCenter.includes("special.inv1ExternalName") &&
  !officialPrintCenter.includes("lines.push('الاحتياط:") &&
  !officialPrintCenter.includes('official-whatsapp-message') &&
  officialPrintCenter.includes('data-wa-copy') &&
  officialPrintCenter.includes('نسخ الرسالة') &&
  officialPrintCenter.includes('فتح واتساب'),
  'Daily WhatsApp must use the approved numbered format, include floor monitors by period, and retain copy/share actions without an embedded message textarea');

const whatsappMessageSource = officialPrintCenter.slice(
  officialPrintCenter.indexOf('function whatsappDailyMessage('),
  officialPrintCenter.indexOf('function renderWhatsAppDailyControls(')
);
assert.ok(whatsappMessageSource.includes("var periodDigits = {1:'1️⃣',2:'2️⃣'}") &&
  whatsappMessageSource.includes('period.names.map') &&
  !whatsappMessageSource.includes('تفاصيل اللجان') &&
  !whatsappMessageSource.includes('تكليفات التصحيح') &&
  !whatsappMessageSource.includes('committeeDetails') &&
  !whatsappMessageSource.includes('correctionEntries') &&
  !whatsappMessageSource.includes('مراقبو الدور'),
  'WhatsApp message must contain only period-based names, times, date and closing text');



const printDate1 = '2026/12/20';
const printDate2 = '2026/12/21';
const demoTeachers = [
  { id:'print-t1', name:'معلم اختبار أول', subject:'اللغة العربية' },
  { id:'print-t2', name:'معلم اختبار ثان', subject:'الرياضيات' },
  { id:'print-t3', name:'معلم اختبار ثالث' },
  { id:'print-t4', name:'معلم احتياط قديم' },
  { id:'print-t5', name:'معلم مراقب دور فعلي' },
  { id:'print-g12-t1', name:'مراقب ثاني عشر أول' },
  { id:'print-g12-t2', name:'مراقب ثاني عشر ثانٍ' }
];
const demoStages = [
  { id:'grade9', label:'تاسع', committeeNumbers:[1,2] },
  { id:'grade10', label:'عاشر', committeeNumbers:[7] },
  { id:'grade11', label:'حادي عشر', committeeNumbers:[15,16,17] },
  { id:'grade12', label:'ثاني عشر', committeeNumbers:[3,4] }
];
const demoExams = [
  { id:'print-g9',stageId:'grade9',grade:'تاسع',date:printDate1,day:'الأربعاء',subject:'الرياضيات',start:'08:00',end:'09:30',periodId:'1' },
  { id:'print-g10',stageId:'grade10',grade:'عاشر',date:printDate1,day:'الأحد',subject:'اللغة العربية',start:'10:00',end:'11:00',periodId:'1' },
  { id:'print-g11-p1',stageId:'grade11',grade:'حادي عشر',date:printDate1,day:'الأحد',subject:'الرياضيات المتقدمة',start:'12:00',end:'13:00',periodId:'1' },
  { id:'print-g11-p2',stageId:'grade11',grade:'حادي عشر',date:printDate1,day:'الأحد',subject:'الرياضيات الأساسية',start:'14:00',end:'15:30',periodId:'2' },
  { id:'print-g11-single',stageId:'grade11',grade:'حادي عشر',date:printDate2,day:'الاثنين',subject:'الفنون التشكيلية',start:'08:00',end:'09:30',periodId:'1' },
  { id:'print-g12',stageId:'grade12',grade:'ثاني عشر',date:printDate1,day:'الأحد',subject:'الفيزياء',start:'08:00',end:'10:00',periodId:'1' },
  { id:'print-g12-p2',stageId:'grade12',grade:'ثاني عشر',date:printDate1,day:'الأحد',subject:'الكيمياء',start:'10:30',end:'12:00',periodId:'2' },
  { id:'print-g9-p2',stageId:'grade9',grade:'تاسع',date:printDate1,day:'الأحد',subject:'التربية الإسلامية',start:'10:30',end:'12:00',periodId:'2' }
];
const demoCommittees = [
  { uid:'print-g9_c1',examId:'print-g9',stageId:'grade9',grade:'تاسع',date:printDate1,day:'الأحد',subject:'الرياضيات',start:'08:00',end:'09:30',periodId:'1',committeeNum:1 },
  { uid:'print-g10_c7',examId:'print-g10',stageId:'grade10',grade:'عاشر',date:printDate1,day:'الأحد',subject:'اللغة العربية',start:'10:00',end:'11:00',periodId:'1',committeeNum:7 },
  { uid:'print-g11-p1_c15',examId:'print-g11-p1',stageId:'grade11',grade:'حادي عشر',date:printDate1,day:'الأحد',subject:'الرياضيات المتقدمة',start:'12:00',end:'13:00',periodId:'1',committeeNum:15 },
  { uid:'print-g11-p2_c16',examId:'print-g11-p2',stageId:'grade11',grade:'حادي عشر',date:printDate1,day:'الأحد',subject:'الرياضيات الأساسية',start:'14:00',end:'15:30',periodId:'2',committeeNum:16 },
  { uid:'print-g11-single_c17',examId:'print-g11-single',stageId:'grade11',grade:'حادي عشر',date:printDate2,day:'الاثنين',subject:'الفنون التشكيلية',start:'08:00',end:'09:30',periodId:'1',committeeNum:17 },
  { uid:'print-g12_c3',examId:'print-g12',stageId:'grade12',grade:'ثاني عشر',date:printDate1,day:'الأحد',subject:'الفيزياء',start:'08:00',end:'10:00',periodId:'1',committeeNum:3 },
  { uid:'print-g12-p2_c4',examId:'print-g12-p2',stageId:'grade12',grade:'ثاني عشر',date:printDate1,day:'الأحد',subject:'الكيمياء',start:'10:30',end:'12:00',periodId:'2',committeeNum:4 },
  { uid:'print-g9-p2_c2',examId:'print-g9-p2',stageId:'grade9',grade:'تاسع',date:printDate1,day:'الأحد',subject:'التربية الإسلامية',start:'10:30',end:'12:00',periodId:'2',committeeNum:2 }
];
const demoAssignments = [
  { uid:'print-g9_c1',inv1:demoTeachers[0],inv2:demoTeachers[1] },
  { uid:'print-g10_c7',inv1:demoTeachers[0],inv2:demoTeachers[2] },
  { uid:'print-g11-p1_c15',inv1:demoTeachers[1],inv2:demoTeachers[2] },
  { uid:'print-g11-p2_c16',inv1:demoTeachers[1],inv2:demoTeachers[2] },
  { uid:'print-g11-single_c17',inv1:demoTeachers[0],inv2:null,dashboardManualOverride:{requiredMonitorCount:1} },
  { uid:'print-g12_c3',inv1:demoTeachers[5],inv2:demoTeachers[6] },
  { uid:'print-g12-p2_c4',inv1:demoTeachers[5],inv2:demoTeachers[6] },
  { uid:'print-g9-p2_c2',inv1:demoTeachers[4],inv2:demoTeachers[5] },
  { uid:'print-range-start',inv1:demoTeachers[0],inv2:demoTeachers[1] },
  { uid:'print-range-end',inv1:demoTeachers[0],inv2:demoTeachers[1] }
];
const matrixRangeStart = '2026/12/22';
const matrixRangeEnd = '2026/12/30';
demoCommittees.push(
  { uid:'print-range-start',examId:'print-range-start',stageId:'grade9',grade:'تاسع',date:matrixRangeStart,day:'الثلاثاء',subject:'الرياضيات',start:'08:00',end:'09:00',periodId:'1',committeeNum:1 },
  { uid:'print-range-end',examId:'print-range-end',stageId:'grade9',grade:'تاسع',date:matrixRangeEnd,day:'الأربعاء',subject:'الرياضيات',start:'08:00',end:'09:00',periodId:'1',committeeNum:1 }
);
const demoState = {
  examStages:demoStages,
  examSchedule:demoExams,
  assignments:demoAssignments,
  teachers:{omani:demoTeachers,expat:[]},
  floorMonitorAssignments:[
    {date:printDate1,periodId:'1',teacherId:'print-t5'},
    {date:printDate1,periodId:'99',teacherId:'print-t4'},
    {date:printDate1,periodId:'1',displayName:'هشام البدوي',manualOnly:true,subjectKey:'الرياضيات'},
    {date:printDate1,periodId:'1',displayName:'اسم خارجي رقم 1',manualOnly:true,subjectKey:'الرياضيات'},
    {date:printDate1,periodId:'1',displayName:'مراقب خارجي مجهول',manualOnly:true,subjectKey:'الرياضيات'}
  ],
};
const printDocument = {
  getElementById(){return null;},
  body:{innerText:'الفصل الدراسي الأول — الدور الأول'}
};
const specialCommitteeTestRows = [
  {
    uid:'special_20261220_480_570_grade9',date:printDate1,day:'الأحد',
    start:'08:00',end:'12:00',startMin:480,endMin:720,actualMinutes:180,hours:3,
    segments:[
      {start:'08:00',end:'09:30',startMin:480,endMin:570},
      {start:'10:30',end:'12:00',startMin:630,endMin:720}
    ],
    periodId:'special-day',stageIds:['grade9'],stageLabels:['تاسع'],
    subject:'اختبارات اللجنة الخاصة',inv1:demoTeachers[3],inv2:null,requiredMonitorCount:1
  },
  {
    uid:'special_20261220_630_720_grade12',date:printDate1,day:'الأحد',
    start:'10:30',end:'12:00',startMin:630,endMin:720,actualMinutes:90,hours:1.5,
    segments:[{start:'10:30',end:'12:00',startMin:630,endMin:720}],
    periodId:'special-day',stageIds:['grade12'],stageLabels:['ثاني عشر'],
    subject:'اختبارات اللجنة الخاصة',inv1:demoTeachers[3],inv2:demoTeachers[4],requiredMonitorCount:2
  }
];
const printWindow = {
  document:null,console,
  ExamSpecialCommittee:{
    getPrintRecords(options={}) {
      return specialCommitteeTestRows.filter(record =>
        (!options.date || record.date===String(options.date).replace(/-/g,'/')) &&
        (!options.stageId || record.stageIds.includes(options.stageId))
      );
    }
  }
};
const printMetrics = {activeCommitteeReads:0};
const printSandbox = {
  window:printWindow,document:printDocument,state:demoState,
  examCloudRevision:3,examCloudPendingPayload:null,
  printMetrics,
  getActiveCommittees(){printMetrics.activeCommitteeReads++;return demoCommittees;},
  getCoreDistributionTeacherRoster(people){return people;},
  getStageClassSetting(exam,committeeNum){
    return {status:'single',subject:exam.subject,start:exam.start,end:exam.end,periodId:exam.periodId};
  },
  getExamPeriodId(record){
    const explicit = String(record?.periodId || record?.periodNumber || record?.period || '').trim();
    if (explicit) return explicit;
    const startMin = Number(record?.startMin);
    if (Number.isFinite(startMin)) return 'start-' + startMin;
    return 'start-' + String(record?.start || 'unknown');
  },
  getExamPeriodLabel(record){
    if(record.periodId==='1') return 'الفترة الأولى';
    if(record.periodId==='2') return 'الفترة الثانية';
    return 'الفترة '+record.start+'–'+record.end;
  },
  getRequiredMonitorCount(record){
    return record.uid === 'print-g11-single_c17' ? 1 : 2;
  },
  examClassCode(grade,committeeNum){
    const stage = demoStages.find(item => item.label === grade);
    const prefix = ({'تاسع':'9','عاشر':'10','حادي عشر':'11','ثاني عشر':'12'})[grade];
    const index = stage ? stage.committeeNumbers.map(String).indexOf(String(committeeNum)) : -1;
    return prefix && index >= 0 ? prefix + '/' + (index + 1) : String(grade);
  }
};
vm.runInNewContext(officialPrintCenter,{...printSandbox},{filename:'exam-command-print-center.test.js'});
const printApi = printWindow.ExamOfficialPrintCenter;
assert.ok(printApi,'The official print center must expose its read-only report models for regression checks');
const twoPeriodMatrix = printApi.matrixModel([printDate1]);
const t2DayOne = twoPeriodMatrix.duties.get('id:print-t2|'+printDate1);
const t4DayOne = twoPeriodMatrix.duties.get('id:print-t4|'+printDate1);
assert.ok(twoPeriodMatrix.doublePeriodStageDates.has(printDate1+'|grade11') &&
  t2DayOne.grade11.has('x1') && t2DayOne.grade11.has('x2'),
  'A day explicitly configured with both Grade 11 periods must show x1 and x2');
const t1DayOne = twoPeriodMatrix.duties.get('id:print-t1|'+printDate1);
const t5Grade9DayOne = twoPeriodMatrix.duties.get('id:print-t5|'+printDate1);
assert.ok(twoPeriodMatrix.doublePeriodStageDates.has(printDate1+'|grade9') &&
  t1DayOne.assignments.some(x=>x.stageId==='grade9' && x.periodMark==='x1') &&
  t5Grade9DayOne.assignments.some(x=>x.stageId==='grade9' && x.periodMark==='x2'),
  'Grade 9 must show x1 and x2 when both periods are explicitly configured');
const t6DayOne = twoPeriodMatrix.duties.get('id:print-g12-t2|'+printDate1);
assert.ok(twoPeriodMatrix.doublePeriodStageDates.has(printDate1+'|grade12') &&
  t6DayOne.assignments.filter(x=>x.stageId==='grade12').length===2 &&
  t6DayOne.assignments.some(x=>x.stageId==='grade12' && x.periodMark==='x1') &&
  t6DayOne.assignments.some(x=>x.stageId==='grade12' && x.periodMark==='x2'),
  'Grade 12 must show x1 and x2 when both periods are explicitly configured');
const t5DayOne = twoPeriodMatrix.duties.get('id:print-t5|'+printDate1);
assert.ok(t4DayOne &&
  t4DayOne.assignments.some(item => item.specialCommittee && item.stageId==='grade9') &&
  !t4DayOne.floorMonitor && t5DayOne && t5DayOne.floorMonitor,
  'The matrix must include the saved special-committee duty while continuing to ignore orphaned floor-monitor periods');
const specialSignature = printApi.signatureHtml([printDate1]);
assert.ok(specialSignature.includes('اللجنة الخاصة') &&
  specialSignature.includes('معلم احتياط قديم') &&
  specialSignature.includes('مراقب ثاني عشر أول'),
  'The daily signature sheet must append special committee monitors to the appropriate selected-grade and period sheets');
const specialComprehensive = printApi.comprehensiveReportHtml([printDate1]);
assert.ok(specialComprehensive.includes('اللجنة الخاصة') &&
  specialComprehensive.includes('معلم احتياط قديم') &&
  specialComprehensive.includes('ثاني عشر'),
  'The comprehensive daily report must show the selected special committee in its grade-specific scope');
const specialMatrix = printApi.matrixModel([printDate1]);
assert.ok(specialMatrix.duties.get('id:print-t4|'+printDate1)?.assignments.some(item =>
  item.specialCommittee && item.stageId==='grade9') &&
  specialMatrix.duties.get('id:print-t4|'+printDate1)?.assignments.some(item =>
    item.specialCommittee && item.stageId==='grade12'),
  'The teacher matrix must show the special committee in every selected grade column without adding it to ordinary assignments');
const specialCoreHours = printApi.hoursModel('core',[printDate1]);
assert.equal(specialCoreHours.duties.get('id:print-t4|'+printDate1)?.coreMinutes,180,
  'A special committee linked to Grade 9 must add its actual 90 minutes to the teacher core workload');
const specialGrade12Hours = printApi.hoursModel('grade12',[printDate1]);
assert.equal(specialGrade12Hours.duties.get('id:print-t4|'+printDate1)?.grade12Minutes,90,
  'A special committee linked only to Grade 12 must stay in the independent Grade 12 workload projection');
const specialWhatsApp = printApi.whatsappDailyMessage(printDate1);
assert.ok(specialWhatsApp.includes('معلم احتياط قديم') &&
  specialWhatsApp.includes('الفترة الأولى') && specialWhatsApp.includes('الفترة الثانية'),
  'The daily WhatsApp message must include special committee monitors under the selected grades official exam periods');
const specialDates = printApi.matrixModel([printDate1]);
assert.equal(specialDates.dates[0],printDate1,
  'Special-committee dates must participate in the daily teacher matrix even when date filters are used');

const singlePeriodMatrix = printApi.matrixModel([printDate2]);
const t1DayTwo = singlePeriodMatrix.duties.get('id:print-t1|'+printDate2);
assert.ok(!singlePeriodMatrix.doublePeriodDates.has(printDate2) &&
  t1DayTwo.grade11.has('x') && !t1DayTwo.grade11.has('x1') && !t1DayTwo.grade11.has('x2'),
  'A Grade 11 day with only one configured period must show x without a period number');
const dayMatrixHtml = printApi.matrixHtml([printDate1]);
const dailyMatrixChecks = {
  excludesPhysicsAndChemistry: !dayMatrixHtml.includes('الفيزياء') && !dayMatrixHtml.includes('الكيمياء'),
  includesFloorAndAssignedCells: dayMatrixHtml.includes('om-floor-indicator') && dayMatrixHtml.includes('om-assigned-cell'),
  dayHeader: dayMatrixHtml.includes('class="day-head om-day-head day-a"'),
  grade9Header: dayMatrixHtml.includes('class="stage-subhead om-stage-head day-a">9</th>'),
  grade10Header: dayMatrixHtml.includes('class="stage-subhead om-stage-head day-a">10</th>'),
  grade11Header: dayMatrixHtml.includes('class="stage-subhead om-stage-head day-a">11</th>'),
  grade12Header: dayMatrixHtml.includes('class="stage-subhead om-stage-head day-a">12</th>'),
  floorHeader: dayMatrixHtml.includes('class="stage-subhead floor-subhead om-floor-head" title="مراقب الدور / الاحتياط">د/ح</th>'),
  serialColumn: dayMatrixHtml.includes('class="om-index"'),
  legend: dayMatrixHtml.includes('class="om-reference-legend"'),
  oneDirectoryFloorDot: (dayMatrixHtml.match(/class="om-floor-indicator"/g) || []).length === 1,
  externalNameMissingFromMatrix: !dayMatrixHtml.includes('اسم خارجي رقم 1') &&
    !dayMatrixHtml.includes('مراقب خارجي مجهول') && !dayMatrixHtml.includes('هشام البدوي'),
  committeeCode9_1: dayMatrixHtml.includes('<bdi dir="ltr" class="om-ref-committee-code">9/1</bdi>'),
  committeeCode9_2: dayMatrixHtml.includes('<bdi dir="ltr" class="om-ref-committee-code">9/2</bdi>'),
  noDutySubject: !dayMatrixHtml.includes('om-duty-subject'),
  manualOnlyNamesStayOutOfMatrix: !dayMatrixHtml.includes('هشام البدوي') &&
    !dayMatrixHtml.includes('اسم خارجي رقم 1') && !dayMatrixHtml.includes('مراقب خارجي مجهول'),
  noManualOnlyWarning: !dayMatrixHtml.includes('om-reference-warning no-print'),
  noDuplicateTeacherRow: !dayMatrixHtml.includes('<td class="om-teacher">هشام البدوي</td>')
};
const failedDailyMatrixChecks = Object.entries(dailyMatrixChecks)
  .filter(([, passed]) => !passed).map(([name]) => name);
assert.deepEqual(failedDailyMatrixChecks, [],
  'Daily reference matrix failed named checks: ' + failedDailyMatrixChecks.join(', '));
assert.ok(officialPrintCenter.includes("if (kind === 'matrix') return '4.5mm';") &&
  officialPrintCenter.includes('width:287.95mm!important') &&
  officialPrintCenter.includes('background:#1E3A5F!important') &&
  officialPrintCenter.includes('font-family:"Noto Sans Arabic"') &&
  officialPrintCenter.includes('background:#FFF1F2!important') &&
  officialPrintCenter.includes('unicode-bidi:isolate!important'),
  'The matrix PDF keeps the complete date span within landscape A4 width with exact Arabic font, RTL layout and isolated Latin codes');
assert.ok(officialPrintCenter.includes("function restorePreviewStyles()") &&
  officialPrintCenter.includes("restorePreviewStyles();") &&
  officialPrintCenter.includes("URL.revokeObjectURL(url)") &&
  officialPrintCenter.includes("notify('تم إنشاء ملف PDF والتحقق من احتوائه على محتوى مرئي.','success')") &&
  officialPrintCenter.includes("audit.nonWhiteSamples < 1") &&
  !officialPrintCenter.includes("var frame = existingFrame") &&
  !officialPrintCenter.includes("addEventListener('afterprint'"),
  'PDF generation must restore preview styling, revoke its temporary URL, and reject empty raster output without a hidden iframe');
assert.ok(dayMatrixHtml.includes('<th class="om-index-head" rowspan="2">#</th>') &&
  dayMatrixHtml.includes('<th class="om-teacher-head" rowspan="2">اسم المعلم</th>') &&
  !dayMatrixHtml.includes('صفحة __PAGE__') &&
  !dayMatrixHtml.includes('om-grade12-matrix-table'),
  'The report retains the reference serial/name layout without separate floor or Grade 12 register pages');
const fullPeriodMatrix = printApi.matrixModel([matrixRangeStart,matrixRangeEnd]);
assert.equal(fullPeriodMatrix.dates.join('|'),
  '2026/12/22|2026/12/23|2026/12/24|2026/12/27|2026/12/28|2026/12/29|2026/12/30',
  'The supervision matrix must include every weekday in the full exam span while skipping Friday and Saturday');
const fullPeriodHtml = printApi.matrixHtml([matrixRangeStart,matrixRangeEnd]);
assert.equal((fullPeriodHtml.match(/class="day-head om-day-head /g) || []).length,7,
  'Every teacher page must display all seven examination-period weekdays on the same sheet');
const nineDayHtml = printApi.matrixHtml([printDate1,matrixRangeStart,matrixRangeEnd]);
assert.equal((nineDayHtml.match(/class="day-head om-day-head /g) || []).length,9,
  'The nine-day reference matrix must keep all nine dates on every page');
assert.equal((nineDayHtml.match(/<col style="width:5\.6900mm">/g) || []).length,36,
  'The nine-day reference matrix must use exactly 36 grade columns at 5.69mm each with a 0.36mm collapsed-border allowance');
assert.equal((nineDayHtml.match(/<col style="width:3\.7500mm">/g) || []).length,9,
  'The nine-day reference matrix must use exactly nine floor-monitor columns at 3.75mm each');
assert.ok(nineDayHtml.includes('<col style="width:6mm">') && nineDayHtml.includes('<col style="width:43mm">'),
  'The nine-day reference matrix must keep the 6mm serial and 43mm teacher-name columns');
assert.ok(fullPeriodHtml.includes('الفترة: <bdi dir="ltr">22/12/2026 — 30/12/2026</bdi>') &&
  fullPeriodHtml.includes('class="om-index-head"') &&
  !fullPeriodHtml.includes('صفحة 1 من 1') &&
  !fullPeriodHtml.includes('الجمعة') && !fullPeriodHtml.includes('السبت'),
  'The printed matrix must show the complete requested date span in an isolated LTR date label without weekend columns');
const savedReferenceRoster = demoState.teachers;
const savedReferenceAssignments = demoState.assignments;
const savedReferenceFloor = demoState.floorMonitorAssignments;
const savedSpecialPrintRecords = printWindow.ExamSpecialCommittee.getPrintRecords;
const referenceSupervisorRoster = Array.from({length:17},(_,index)=>({
  id:'reference-floor-teacher-'+(index+1),
  name:'مراقب اختبار '+String(index+1).padStart(2,'0')
}));
demoState.teachers = {
  omani:referenceSupervisorRoster.concat(Array.from({length:47},(_,index)=>({
    id:'reference-teacher-'+(index+1),name:'معلم مرجعي '+(index+1)
  }))),
  expat:[]
};
demoState.assignments = [];
demoState.floorMonitorAssignments = referenceSupervisorRoster.map(teacher => ({
  date:printDate1,periodId:'1',teacherId:teacher.id,subjectKey:'الرياضيات'
})).concat([{
  date:printDate1,periodId:'1',displayName:'هشام البدوي',manualOnly:true,subjectKey:'الرياضيات'
}]);
printWindow.ExamSpecialCommittee.getPrintRecords = () => [];
const reference64Html = printApi.matrixHtml([printDate1,matrixRangeStart,matrixRangeEnd]);
const referenceFloorDots = (reference64Html.match(/class="om-floor-indicator"/g) || []).length;
const referenceUnmatchedAlert = reference64Html.match(/<aside id="unmatched-alert"[\s\S]*?<\/aside>/);
assert.equal(referenceFloorDots,17,'The 64-teacher reference matrix must show exactly 17 matched floor-monitor dots');
assert.equal(referenceUnmatchedAlert, null,
  'Manual-only names must stay out of the teacher matrix without adding warning panels or changing its layout');
const reference64Pages = reference64Html.split('<section class="om-page om-reference-page ').slice(1)
  .map(section => section.split('</section>')[0]);
assert.equal(reference64Pages.length,3,'Sixty-four teachers must occupy exactly three A4 landscape pages');
assert.deepEqual(reference64Pages.map(page => (page.match(/class="om-reference-row"/g)||[]).length),[20,22,22],
  'The 64-teacher reference must paginate 20 rows, then 22, then 22');
assert.ok(reference64Pages[0].includes('وزارة التعليم') && reference64Pages[0].includes('om-reference-legend') &&
  !reference64Pages[1].includes('وزارة التعليم') && !reference64Pages[1].includes('om-reference-legend') &&
  !reference64Pages[2].includes('وزارة التعليم') && !reference64Pages[2].includes('om-reference-legend'),
  'The ministry header and three-item legend must appear on the first page only');
assert.ok(reference64Pages.every(page => (page.match(/class="day-head om-day-head /g)||[]).length===9) &&
  reference64Pages.every(page => (page.match(/class="stage-subhead/g)||[]).length===45),
  'All nine dates and all 45 grade/floor headings must appear on each page');
assert.ok(reference64Pages[2].includes('<td class="om-index">64</td>') &&
  !reference64Html.includes('تاريخ الطباعة') && !reference64Html.includes('سجل التكليفات'),
  'The third page must end at serial 64 without footer text');
demoState.teachers = savedReferenceRoster;
demoState.assignments = savedReferenceAssignments;
demoState.floorMonitorAssignments = savedReferenceFloor;
printWindow.ExamSpecialCommittee.getPrintRecords = savedSpecialPrintRecords;

printMetrics.activeCommitteeReads = 0;
const oneDayHours = printApi.hoursModel('core',[printDate1]);
assert.equal(printMetrics.activeCommitteeReads,1,
  'The hours report must expand the active committee schedule once, not once per floor-monitor assignment');
assert.equal(oneDayHours.duties.get('id:print-t2|'+printDate1).totalMinutes,240,
  'The actual duty model must sum both committee durations in minutes');
assert.ok(oneDayHours.roster[0].id === 'print-t2' &&
  oneDayHours.roster[0].actualMinutes >= oneDayHours.roster[1].actualMinutes,
  'The actual-hours roster must be ordered from the highest total to the lowest');
const combinedDayHours = printApi.hoursModel('combined',[printDate1]);
assert.equal(combinedDayHours.roster.find(teacher => teacher.id === 'print-t1')?.actualDutyCount,1,
  'Combined workload must count a teacher/date once even when the teacher has more than one period assignment');
assert.ok(printApi.hoursHtml([printDate1]).includes('<th class="oh-days-head">أيام المراقبة</th>') &&
  !printApi.hoursHtml([printDate1]).includes('أيام المراقبة (تواريخ فريدة)'),
  'The combined actual-hours report must expose the unique-date count beside the hours total');
const comprehensiveDay = printApi.comprehensiveReportHtml([printDate1]);
const comprehensiveCoreModel = printApi.signatureModel(printDate1, 'core');
console.log('[comprehensive print diagnostic]', {
  floorMonitors: comprehensiveCoreModel.floorMonitors,
  hasHeader: comprehensiveDay.includes('الكشف الشامل للجان والمراقبين'),
  hasFloorMonitor: comprehensiveDay.includes('معلم مراقب دور فعلي'),
  hasReserveTable: comprehensiveDay.includes('reserve-table'),
  hasManualFloorLabel: comprehensiveDay.includes('مراقبو الدور — تعيين يدوي')
});
assert.ok(comprehensiveDay.includes('الكشف الشامل للجان والمراقبين') &&
  comprehensiveDay.includes('معلم مراقب دور فعلي') &&
  comprehensiveDay.includes('مراقبو الدور — تعيين يدوي') &&
  comprehensiveDay.includes('معلم احتياط قديم') &&
  comprehensiveDay.includes('cr-special-row') &&
  comprehensiveDay.includes('cr-floor-table'),
  'The comprehensive report must show the special-committee monitor as a special duty, preserve manual floor monitors and show saved reserve duties when present');
printMetrics.activeCommitteeReads = 0;
const rankedHoursHtml = printApi.hoursHtml([printDate1]);
assert.equal(printMetrics.activeCommitteeReads,1,
  'The hours HTML renderer must reuse its single schedule snapshot for every date header and row');
assert.ok(rankedHoursHtml.includes('أربع ساعات'),
  'The hours report must print the exact four-hour total in readable Arabic for the teacher with three saved duties');
assert.ok(rankedHoursHtml.includes('اللغة العربية') && rankedHoursHtml.includes('الرياضيات') &&
  rankedHoursHtml.includes('oh-specialty'),
  'The hours report must show each teacher specialty from the live teacher directory');
const singleSeatSignatureHtml = printApi.signatureHtml([printDate2]);
assert.ok(singleSeatSignatureHtml.includes('class="sig-single-row"') &&
  singleSeatSignatureHtml.includes('class="sig-single-row sig-single-signature"') &&
  !singleSeatSignatureHtml.includes('aria-label="المراقب الثاني: —">—</div>'),
  'A single-monitor committee must use one merged name/signature cell without an unused second-monitor dash');
const daySignatureHtml = printApi.signatureHtml([printDate1]);
assert.ok(daySignatureHtml.includes('هشام البدوي') &&
  daySignatureHtml.includes('اسم خارجي رقم 1') &&
  daySignatureHtml.includes('مراقب خارجي مجهول'),
  'Manually typed external floor-monitor names belong on the daily signature sheet only');
const dailySignatureChecks = {
  floorTitle: daySignatureHtml.includes('مراقب الدور'),
  noPluralFloorTitle: !daySignatureHtml.includes('مراقبو الدور'),
  floorTeacher: daySignatureHtml.includes('معلم مراقب دور فعلي'),
  specialMonitor: daySignatureHtml.includes('معلم احتياط قديم'),
  specialTitle: daySignatureHtml.includes('اللجنة الخاصة'),
  specialRow: daySignatureHtml.includes('special-signature-row'),
  ministry: daySignatureHtml.includes('وزارة التعليم'),
  school: daySignatureHtml.includes('مدرسة أبو دجانة الأنصاري'),
  gradeRange: daySignatureHtml.includes('<bdi class="sig-school-range" dir="ltr" lang="en" style="direction:ltr;unicode-bidi:bidi-override">(9-12)</bdi>') && daySignatureHtml.includes('sig-school-name'),
  country: daySignatureHtml.includes('سلطنة عُمان'),
  classCode: daySignatureHtml.includes('<bdi class="sig-grade-pair" dir="ltr" lang="en" style="direction:ltr;unicode-bidi:bidi-override"><span dir="ltr">11</span><span dir="ltr">/</span><span dir="ltr">1</span></bdi>'),
  noPlainCountry: !daySignatureHtml.includes('سلطنة عمان'),
  noOldMinistry: !daySignatureHtml.includes('وزارة التربية والتعليم'),
  noOldDuty: !daySignatureHtml.includes('التكليف البديل'),
  noControllerSignature: !daySignatureHtml.includes('توقيع مسؤول الكنترول'),
  noWrongMonitorCell: !daySignatureHtml.includes('معلم اختبار ثان</td>'),
  noExamTime: !daySignatureHtml.includes('08:00'),
  noArrivalTime: !daySignatureHtml.includes('وقت الحضور')
};
console.log('[daily signature checks]', dailySignatureChecks);
assert.ok(Object.values(dailySignatureChecks).every(Boolean),
  'The daily signature sheet must use the requested school header and numeric class code, show only the explicitly saved floor monitor, and omit legacy reserve/approval/time fields');
const filteredTimetable = printApi.timetableModel([printDate2]);
assert.equal(filteredTimetable.length,1,
  'A selected single date must exclude all other examination dates');
assert.ok(printApi.timetableHtml([printDate2]).includes('الفنون التشكيلية (11/3)'),
  'The timetable must show the exact elective subject with its actual Grade 11 class');
const summaryDayHtml = printApi.summaryHtml([printDate1]);
assert.ok(summaryDayHtml.includes('الفترة الأولى') && summaryDayHtml.includes('الفترة الثانية') &&
  summaryDayHtml.includes('period-second'),
  'The summary must distinguish explicitly saved first and second periods');

assert.ok(html.includes('id="edm-floor-monitor-orphans-global"') &&
  distributionManager.includes('function renderGlobalFloorMonitorOrphans()') &&
  distributionManager.includes("!rosterIds.has(String(item.teacherId || ''))") &&
  distributionManager.includes('المعلم غير موجود في دليل المعلمين') &&
  html.includes('activePeriodKeys.has(targetDate + \'|\' + String(item.periodId || \'\'))') &&
  css.includes('.edm-floor-monitor-orphans-head'),
  'Removed-period and removed-teacher floor-monitor records must remain globally visible and must not block eligibility');

assert.ok(!allocation.includes('floorMonitorConflict(') &&
  !html.includes('floorMonitorConflictForBalance') &&
  !html.includes('ConstraintValidator.isFloorMonitorConflict(teacher, committee'),
  'Committee allocation and manual committee replacement must not consume the independent floor-monitor records');
const floorConflictStart = distributionManager.indexOf('function floorMonitorConflict(');
const floorConflictEnd = distributionManager.indexOf('function renderFloorMonitorAssignments(', floorConflictStart);
const manualFloorConflictSource = distributionManager.slice(floorConflictStart, floorConflictEnd);
const independentFloorSaveStart = distributionManager.indexOf('async function saveIndependentFloorMonitorSelection(');
const independentFloorSaveEnd = distributionManager.indexOf('function typedFloorMonitorId(', independentFloorSaveStart);
const independentFloorSaveSource = distributionManager.slice(independentFloorSaveStart, independentFloorSaveEnd);
const independentFloorCandidatesStart = distributionManager.indexOf('function getIndependentFloorMonitorCandidatesFromContext(');
const independentFloorCandidatesEnd = distributionManager.indexOf('function getIndependentFloorMonitorCandidates(', independentFloorCandidatesStart);
const independentFloorCandidatesSource = distributionManager.slice(independentFloorCandidatesStart, independentFloorCandidatesEnd);
const teacherDayAvailabilityStart = distributionManager.indexOf('function hasTeacherDayException(');
const teacherDayAvailabilityEnd = distributionManager.indexOf('const canEditGradingRelease =', teacherDayAvailabilityStart);
const teacherDayAvailabilitySource = distributionManager.slice(teacherDayAvailabilityStart, teacherDayAvailabilityEnd);
const finalFloorApprovalStart = html.indexOf('function getFloorMonitorApprovalViolations(');
const finalFloorApprovalEnd = html.indexOf('function getInteractiveAssignmentApprovalViolations(', finalFloorApprovalStart);
const finalFloorApprovalSource = html.slice(finalFloorApprovalStart, finalFloorApprovalEnd);
const floorAssignmentIssuesSource = html.match(/function getFloorMonitorAssignmentIssues\([\s\S]*?\n    async function runDistribution/);
assert.ok(floorAssignmentIssuesSource &&
  floorAssignmentIssuesSource[0].includes('ConstraintValidator.isGradingReleaseDay') &&
  floorAssignmentIssuesSource[0].includes('لديه تفريغ للتصحيح'),
  'Floor-monitor assignment validation must reject teachers on their correction-release day');
const floorApprovalStart = html.indexOf('function getFloorMonitorAssignmentIssues(');
const floorApprovalEnd = html.indexOf('async function runDistribution(', floorApprovalStart);
const manualFloorApprovalSource = html.slice(floorApprovalStart, floorApprovalEnd);
const directoryReleaseProjectionStart = managementView.indexOf('const releaseEntries=getTeacherGroupGradingReleaseEntries(');
const directoryReleaseProjectionEnd = managementView.indexOf('heading=`', directoryReleaseProjectionStart);
const directoryReleaseProjection = managementView.slice(directoryReleaseProjectionStart, directoryReleaseProjectionEnd);
assert.ok(uiHelpers.includes('function getTeacherGroupGradingReleaseEntries(') &&
  !uiHelpers.includes('group.teachers.filter(t => (t.excludedDates || []).includes(date))') &&
  managementView.includes('ConstraintValidator.buildReleaseMap') &&
  managementView.includes("row.status === 'released'") &&
  directoryReleaseProjectionStart >= 0 && directoryReleaseProjectionEnd > directoryReleaseProjectionStart &&
  managementView.includes('أيام التفريغ للتصحيح') &&
  !directoryReleaseProjection.includes('excludedDates'),
  'Teacher department cards and group headings must show approved bulk subject release dates only; individual exclusions stay out of the group projection');
assert.ok(floorConflictStart >= 0 && floorConflictEnd > floorConflictStart &&
  !manualFloorConflictSource.includes('ConstraintValidator.isExcused') &&
  manualFloorConflictSource.includes('ConstraintValidator.isGradingReleaseDay') &&
  independentFloorSaveStart >= 0 && independentFloorSaveEnd > independentFloorSaveStart &&
  independentFloorSaveSource.includes('hasTeacherDayException(teacher, keyDate)') &&
  independentFloorSaveSource.includes('hasTeacherCorrectionRelease(teacher, keyDate, releaseMap)') &&
  independentFloorSaveSource.includes('currentGroupIds.has(id)') &&
  independentFloorCandidatesStart >= 0 && independentFloorCandidatesEnd > independentFloorCandidatesStart &&
  independentFloorCandidatesSource.includes('hasTeacherDayException(source, keyDate)') &&
  independentFloorCandidatesSource.includes('const hasCorrectionRelease = teacher => hasTeacherCorrectionRelease(teacher, keyDate, releaseMap)') &&
  independentFloorCandidatesSource.includes('!hasCorrectionRelease(source)') &&
  independentFloorCandidatesSource.includes('currentGroupIds.has(teacher.id)') &&
  teacherDayAvailabilityStart >= 0 && teacherDayAvailabilityEnd > teacherDayAvailabilityStart &&
  teacherDayAvailabilitySource.includes('ConstraintValidator.isExcused') &&
  teacherDayAvailabilitySource.includes('ConstraintValidator.isGradingReleaseDay'),
  'New floor-monitor candidates and saves must exclude individual exceptions and correction-release days; existing selected rows remain preserved for removal');
assert.ok(correctionMoveStart >= 0 && correctionMoveEnd > correctionMoveStart &&
  correctionMoveSource.includes('ConstraintValidator.isGradingReleaseDay(teacher,date,releasePlan.releaseMap)') &&
  correctionMoveSource.includes('floorChecker(teacher,{date})'),
  'Moving a correction-release date must still revalidate the full teacher cohort against committee and floor-monitor conflicts.');
assert.ok(floorApprovalStart >= 0 && floorApprovalEnd > floorApprovalStart &&
  !manualFloorApprovalSource.includes('ConstraintValidator.isExcused') &&
  manualFloorApprovalSource.includes('ConstraintValidator.isGradingReleaseDay') &&
  finalFloorApprovalStart >= 0 && finalFloorApprovalEnd > finalFloorApprovalStart &&
  !finalFloorApprovalSource.includes('ConstraintValidator.isExcused') &&
  finalFloorApprovalSource.includes('ConstraintValidator.isGradingReleaseDay') &&
  finalFloorApprovalSource.includes('hasFloorDuty(person, committee)') &&
  rules.includes('this.isExcused(inv, c.date)') && allocation.includes('!ConstraintValidator.isExcused(teacher, committee.date)') &&
  allocation.includes('!ConstraintValidator.isGradingReleaseDay(teacher, committee.date, releaseMap)'),
  'Floor-monitor assignment validation and official approval must reject correction-release dates, while personal committee exceptions stay independent and committee allocation rejects unavailable teachers and same-day committee/floor double-booking');
assert.ok(html.includes('const collectOfficialBaselineViolations = () =>') &&
  html.includes('const onlyNewApprovalViolations = (current, baseline) =>') &&
  html.includes("failureStage:'official-baseline-validation'") &&
  html.includes('newScheduleViolations') &&
  html.includes('newIndependentFloorViolations') &&
  html.includes('newIndependentInteractiveViolations') &&
  html.includes('baselineStateKeys = [...new Set([') &&
  html.includes("'gradingReleaseDecisions'") &&
  html.includes('state[key] = cloneExamSnapshot(officialSnapshot[key])') &&
  html.includes('const baselineActive = getActiveCommittees(officialRows)') &&
  html.includes('const officialReleasePlan = ConstraintValidator.buildReleaseMap(') &&
  html.includes('baselineActive,undefined,{skipRecommendationOptimization:true}') &&
  html.includes('officialReleasePlan.releaseMap') &&
  html.includes('baselineStateKeys.forEach(key => { state[key] = savedState[key]; })') &&
  html.includes('const officialBaseline = !validation.ok ? collectOfficialBaselineViolations() : null;') &&
  html.includes('const newIndependentFloorViolations = independentFloorViolations;') &&
  html.includes("startsWith('تعارض تخصص (')") &&
  html.includes('const baselineInteractiveResult = getInteractiveAssignmentApprovalViolations(') &&
  html.includes('interactiveSubjectConflicts') &&
  html.includes('const currentInteractiveNonSubjectViolations = independentInteractiveViolations.filter(') &&
  html.includes('const newIndependentInteractiveViolations = [') &&
  html.includes('officialBaseline?.interactiveSubjectConflicts || []') &&
  !html.includes('officialBaseline?.floor') &&
  !html.includes('officialBaseline?.interactive || []') &&
  html.includes('getFloorMonitorApprovalViolations(committees,active,release.releaseMap,true)'),
  'Daily signature approval may ignore only unchanged official subject-specialization warnings and other pre-existing schedule-level warnings using an independently rebuilt official release map; all floor-monitor conflicts and every non-subject interactive duty/eligibility conflict remain hard blockers, all active draft state pointers are restored, and the baseline fails closed when it cannot be validated.');

console.log('Exam Control external asset and offline stylesheet tests passed.');


assert.ok(interactiveEditor.includes('const sortTeachersByActualHours =') &&
  interactiveEditor.includes('actualHoursForTeacher(b,stats)-actualHoursForTeacher(a,stats)') &&
  interactiveEditor.includes('const baseTeacherOrder=new Map(sortedPeople.map') &&
  interactiveEditor.includes('const orderedFiltered=people.slice().sort') &&
  interactiveEditor.includes('Number(baseTeacherOrder.get(aId)??0)-Number(baseTeacherOrder.get(bId)??0)'),
  'The interactive matrix must preserve descending actual-hours order within the explicit day-status and search-priority groups.');
assert.ok(interactiveEditor.includes('edm-ie-storage{position:static;top:auto') &&
  interactiveEditor.includes('edm-ie-pools{max-height:58vh;min-height:120px;overflow-y:auto'),
  'The storage tray must remain in normal page flow while the teacher pools scroll independently.');
assert.ok(distributionManager.includes('const releaseDateInput = hasPendingDate') &&
  distributionManager.includes(': storedDate;'),
  'The manager must not auto-fill a correction date from the minimum allowed date.');
assert.ok(interactiveEditor.includes("row?.releaseScope?'|'+String(row.releaseScope):''"),
  'Correction cards must retain release-scope tokens for every saved date.');
assert.ok(officialPrintCenter.includes('function printScienceTeacherSpecialtyRole(teacher)') &&
  officialPrintCenter.includes('function printCorrectionRowMatchesTeacherSpecialty(teacher, row)') &&
  officialPrintCenter.includes("if (subject === 'الفيزياء') return 'physics';") &&
  officialPrintCenter.includes("if (subject === 'الكيمياء') return 'chemistry';") &&
  officialPrintCenter.includes("if (subject === 'الأحياء' || subject === 'العلوم البيئية') return 'biology';") &&
  officialPrintCenter.includes('function roleForSubject(value)') &&
  officialPrintCenter.includes('subjectMatchKeys') &&
  officialPrintCenter.includes('matchSubjects') &&
  (officialPrintCenter.match(/printCorrectionRowMatchesTeacherSpecialty\(teacher, row\)/g) || []).length >= 1,
  'Print correction markers must use the exact Science specialty mapping and accept legacy subject-key rows.');
assert.ok(browserTests.includes('actual-hours print assigns Science correction days only to the matching specialty') &&
  browserTests.includes('إسلام أحمد ابوالمجد') &&
  browserTests.includes('biologyChemistryEntries') &&
  browserTests.includes('biologyEnvironmentEntryCount'),
  'The browser regression must prove the Biology teacher is excluded from Chemistry/Physics days and included on Biology/Environmental Science days.');

const toastLayerMatch = css.match(/#toast-container\s*\{\s*z-index:\s*(\d+)\s*!important;/);
const reserveModalLayerMatch = reserveManager.match(/#modal-exam-reserve-manager\{[^}]*z-index:(\d+)/);
assert.ok(toastLayerMatch && reserveModalLayerMatch && Number(toastLayerMatch[1]) > Number(reserveModalLayerMatch[1]),
  'Reserve manager success and error toasts must render above the reserve modal overlay.');

/*
 * Security regression for the two insertAdjacentHTML dialogs in the interactive
 * Exam Control editor. All variable text and attribute values must pass through esc().
 */
const editorEscStart = interactiveEditor.indexOf('const esc = value =>');
const editorEscEnd = interactiveEditor.indexOf('\n  const dateKey', editorEscStart);
assert.ok(editorEscStart >= 0 && editorEscEnd > editorEscStart,
  'Interactive editor must retain its local HTML escaping helper.');
const editorEscHelper = interactiveEditor.slice(editorEscStart, editorEscEnd);
assert.match(editorEscHelper, /SecurityUtils\.escapeHtml/);
assert.ok(editorEscHelper.includes(String.raw`replace(/[&<>"']/g`),
  'The fallback HTML escaper must encode special characters.');
for (const escapedEntity of ['&amp;', '&lt;', '&gt;', '&quot;', '&#39;']) {
  assert.ok(editorEscHelper.includes(escapedEntity),
    'The HTML escaping helper must encode ' + escapedEntity);
}
const editorFallbackEscaper = vm.runInNewContext(editorEscHelper + "\nesc", {
  SecurityUtils: undefined
});
const hostileHtmlProbe = '<img src="x" onerror="window.__xssProbe=true">';
assert.equal(editorFallbackEscaper(hostileHtmlProbe),
  '&lt;img src=&quot;x&quot; onerror=&quot;window.__xssProbe=true&quot;&gt;',
  'The fallback escaper must render hostile HTML as inert text.');
function editorSecuritySection(startToken, endToken, label) {
  const start = interactiveEditor.indexOf(startToken);
  const end = interactiveEditor.indexOf(endToken, start + startToken.length);
  assert.ok(start >= 0 && end > start, label + ' source section must remain present');
  return interactiveEditor.slice(start, end);
}
const crossDutyCompileSource = editorSecuritySection(
  'function compileCrossDutyMovement()',
  'function selectCrossDutyMode(',
  'Cross-duty preview'
);
for (const pattern of [
  /message\.textContent\s*=/,
  /seatLine\.textContent\s*=/,
  /ledgerLine\.textContent\s*=/,
  /versionLine\.textContent\s*=/,
  /summary\.replaceChildren\(/
]) {
  assert.match(crossDutyCompileSource, pattern,
    'Cross-duty preview must render dynamic data through DOM text APIs: ' + pattern);
}
assert.doesNotMatch(crossDutyCompileSource, /\.innerHTML\s*=/,
  'Cross-duty preview must not parse dynamically constructed HTML.');

const crossDutyDialogSource = editorSecuritySection(
  'function previewCrossDutyMovement(',
  'function captureCrossDutyUndoEntry(',
  'Cross-duty dialog'
);
for (const pattern of [
  /sourceLabel\.textContent\s*=/,
  /targetLabel\.textContent\s*=/,
  /displacedLabel\.textContent\s*=/,
  /swap\.dataset\.crossDutyMode\s*=/,
  /move\.dataset\.crossDutyMode\s*=/,
  /sourceDuty\.dataset\.crossDutyDisplaced\s*=/,
  /temporaryHold\.dataset\.crossDutyDisplaced\s*=/,
  /root\?\.append\(dialog\)/
]) {
  assert.match(crossDutyDialogSource, pattern,
    'Cross-duty dialog must use safe DOM construction: ' + pattern);
}
assert.doesNotMatch(crossDutyDialogSource, /insertAdjacentHTML|\.innerHTML\s*=/,
  'Cross-duty dialog must not use an HTML parser sink.');

const crossDayDialogSource = editorSecuritySection(
  'function showCrossDayTargetPicker(',
  'function matrixCardDropIssue(',
  'Cross-day dialog'
);
for (const pattern of [
  /button\.setAttribute\('data-editor-crossday-seat'/,
  /button\.setAttribute\('data-editor-crossday-uid'/,
  /button\.setAttribute\('data-editor-crossday-slot'/,
  /heading\.textContent\s*=/,
  /schedule\.textContent\s*=/,
  /status\.textContent\s*=/,
  /warning\.textContent\s*=/,
  /teacherLabel\.textContent\s*=/,
  /targetDateLabel\.textContent\s*=/,
  /root\?\.append\(picker\)/
]) {
  assert.match(crossDayDialogSource, pattern,
    'Cross-day dialog must use safe DOM construction: ' + pattern);
}
assert.doesNotMatch(crossDayDialogSource, /insertAdjacentHTML|\.innerHTML\s*=/,
  'Cross-day dialog must not use an HTML parser sink.');


