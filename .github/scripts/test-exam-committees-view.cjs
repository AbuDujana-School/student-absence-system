#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('exam-command.html', 'utf8') + '\n' + fs.readFileSync('exam-command.css', 'utf8') + '\n' + fs.readFileSync('exam-command-core.js', 'utf8') + '\n' + fs.readFileSync('exam-command-cloud.js', 'utf8') + '\n' + fs.readFileSync('exam-command-date-utils.js', 'utf8') + '\n' + fs.readFileSync('exam-command-rules.js', 'utf8') + '\n' + fs.readFileSync('exam-command-viewer.js', 'utf8') + '\n' + fs.readFileSync('exam-command-reports.js', 'utf8') + '\n' + fs.readFileSync('exam-command-allocation.js', 'utf8') + '\n' + fs.readFileSync('exam-command-fairness.js', 'utf8') + '\n' + fs.readFileSync('exam-command-ui-helpers.js', 'utf8') + '\n' + fs.readFileSync('exam-command-dashboard.js', 'utf8') + '\n' + fs.readFileSync('exam-command-results-view.js', 'utf8') + '\n' + fs.readFileSync('exam-command-management-view.js', 'utf8') + '\n' + fs.readFileSync('exam-command-dialog-views.js', 'utf8') + '\n' + fs.readFileSync('exam-command-print-gates.js', 'utf8');
const integration = fs.readFileSync('exam-control-integration.js', 'utf8');
const index = fs.readFileSync('index.html', 'utf8');
const serviceWorker = fs.readFileSync('sw.js', 'utf8');
const distributionManager = fs.readFileSync('exam-command-distribution-manager.js', 'utf8');
const allocation = fs.readFileSync('exam-command-allocation.js', 'utf8');
const officialPrintCenter = fs.readFileSync('exam-command-print-center.js', 'utf8');

assert.match(html, /mode.{0,12}viewer.{0,100}exam-committees-viewer/, 'Viewer mode must be selected before the document renders');

assert.match(html, /id="cmd-priority-queue"/, 'Dashboard must expose the committee priority queue');
assert.match(html, /function renderCommandPriorityQueue\(committees\)[\s\S]*?state\.lastValidation[\s\S]*?state\.distributionDirty/, 'Priority queue must derive statuses from the canonical schedule and validation state');
assert.match(html, /priorityRows\.slice\(0, 8\)/, 'Priority queue must remain compact and must not remove records from the canonical data');
assert.match(html, /data-priority-open=/, 'Priority rows must route to the existing committee or stage workflow');
assert.match(html, /renderCommandPriorityQueue\(committees\)/, 'Priority queue must refresh during the regular dashboard render');
assert.match(html, /id="cmd-kpi-completion-bar"/, 'Completion KPI must include a live progress bar');
assert.match(html, /setAttribute\('aria-valuenow', String\(Math\.min\(100, Math\.max\(0, pct\)\)\)\)/, 'Completion progress must expose its real percentage accessibly');
assert.doesNotMatch(html, /21 صفاً دراسياً/, 'Dashboard must not show a hard-coded committee/class count');
assert.match(html, /id="cmd-live-slot-modal" class="cmd-live-slot-overlay/, 'Existing timeline detail modal must keep its original ID and gain drawer styling');
assert.match(html, /id="exam-viewer-modal" class="exam-viewer-detail-overlay/, 'Viewer detail modal must keep its original ID and gain drawer styling');
assert.match(html, /class="cmd-live-slot-dialog glass-light/, 'Timeline detail drawer must keep the existing slot modal content');
assert.match(html, /class="exam-viewer-detail-panel glass-light/, 'Viewer detail drawer must keep the existing committee details panel');
assert.match(html, /@media \(max-width: 640px\)[\s\S]*?height: min\(86dvh,760px\)/, 'Committee detail panels must become bottom sheets on phones');
assert.match(html, /@media \(max-width: 640px\)[\s\S]*?border-radius: 20px 20px 0 0 !important/, 'Mobile detail panels must have rounded top corners');
assert.match(html, /id="cmd-live-slot-close"/, 'Existing timeline detail close action must remain available');
assert.match(html, /id="cmd-live-timeline"[^>]*aria-label="الخط الزمني الحي للاختبارات"/,
  'The canonical daily timeline must be present in the committees viewer');
assert.ok(html.indexOf('id="cmd-live-timeline"') < html.indexOf('id="exam-viewer-period-controls"'),
  'The daily timeline must appear above the exam period controls');
assert.match(html, /body\.theme-light \.cmd-live-block\s*\{[^}]*background:\s*linear-gradient\(115deg,[\s\S]*?#ffffff[\s\S]*?!important/,
  'Light-theme timeline blocks must use a light background when their labels use dark text');
assert.match(html, /body\.theme-light \.cmd-live-block strong \{ color: #172536 !important; \}/,
  'Light-theme timeline subject labels must retain high-contrast dark text');
assert.doesNotMatch(html, /استعراض لجان الاختبارات|عرض زمني للمراحل/,
  'The duplicate viewer heading and the obsolete timeline description must be removed');
assert.match(html, /function examArabicCommitteeCountLabel\(count\)[\s\S]*?total >= 3 && total <= 10[\s\S]*?return total \+ " لجنة"/,
  'Committee totals must use correct Arabic plural forms');
assert.doesNotMatch(html, /scheduledDates\.push\(today\)/,
  'The timeline must never invent a day without a scheduled committee');
assert.match(html, /data-exam-day-state=/,
  'Each scheduled day card must expose its completed, today or upcoming state');
assert.match(html, /function initializeExamViewerDateRange\(\)[\s\S]*?firstExamDate[\s\S]*?examViewerTodayKey/,
  'The viewer date range must default from the first scheduled exam day to today');
assert.match(html, /input\.showPicker\(\)/,
  'The whole date field must open the browser date picker when clicked');
assert.match(html, /examArabicCommitteeCountLabel\(gradeRecords\.length\)/,
  'Grade heading counts must use Arabic plural forms');
assert.match(html, /html\.exam-committees-viewer body #exam-viewer-root \.exam-viewer-grade-title\{[\s\S]*?font-size:24px!important/,
  'Grade column titles must override the legacy 16px rule with a clearly readable display size');
assert.match(html, /id="exam-viewer-modal-close"/, 'Existing viewer detail close action must remain available');

assert.match(html, /id="exam-viewer-root"/, 'The committees-only screen must exist');

assert.match(html, /function renderExamViewerCommitteeCard\(item, gradeTone\)/, 'Committee cards must use a single state-driven renderer');

assert.match(html, /<span class="exam-viewer-class-code">\s*'\s*\+\s*classMarkup\s*\+\s*'<\/span>/,
  'Committee class codes must render the shared grade-first LTR markup');
assert.match(html, /function examClassCodeMarkup\(grade, committeeNum\)[\s\S]*?exam-class-grade[\s\S]*?exam-class-separator[\s\S]*?exam-class-section/,
  'Class code markup must isolate grade, separator and section to protect RTL ordering');
assert.match(html, /--exam-g9:#1D4ED8;--exam-g9-soft:#60A5FA;/, 'Grade 9 must use the requested sapphire identity');
assert.match(html, /--exam-g10:#047857;--exam-g10-soft:#34D399;/, 'Grade 10 must use the requested emerald identity');
assert.match(html, /--exam-g11:#B45309;--exam-g11-soft:#FBBF24;/, 'Grade 11 must use the requested amber/bronze identity');
assert.match(html, /--exam-g12:#0B192C;--exam-g12-soft:#FBBF24;/, 'Grade 12 must use the requested navy and gold identity');
const finalGradePaletteStart = html.lastIndexOf('/* Final palette enforcement: remove legacy purple grade-11 overrides in every exam surface. */');
assert.ok(finalGradePaletteStart >= 0, 'The final grade palette override must follow all legacy styles');
assert.doesNotMatch(html.slice(finalGradePaletteStart), /#7C3AED|#4C1D95|#8B5CF6/,
  'The final grade palette block must not reintroduce purple into any grade identity');
assert.match(html, /\/\* Final palette enforcement: remove legacy purple grade-11 overrides in every exam surface\. \*\//,
  'The final grade palette override must be present after all legacy CSS rules');
assert.match(html, /body:not\(\.theme-light\) #tab-home button\.stage-card\[data-open-stage="grade11"\]\{[^}]*linear-gradient\(145deg,#78350F 0%,#251B12 100%\)!important/,
  'The final dark Grade 11 home card must be bronze, not violet');
assert.match(html, /html\.exam-committees-viewer body:not\(\.theme-light\) #exam-viewer-root \.exam-viewer-card\[data-grade-tone="grade11"\]\{background:linear-gradient\(145deg,#3F2A17,#211B13\)!important;border-color:#D97706!important\}/,
  'The final dark Grade 11 viewer cards must be bronze, not violet');


const viewerCardStart = html.indexOf('function renderExamViewerCommitteeCard(item, gradeTone)');
const viewerCardEnd = html.indexOf('function renderExamViewer()', viewerCardStart);
const viewerCardSource = html.slice(viewerCardStart, viewerCardEnd);
assert.match(viewerCardSource, /exam-viewer-observer-pair[\s\S]*?المراقب الأول[\s\S]*?المراقب الثاني/,
  'Viewer committee cards must show both assigned invigilator names');
assert.doesNotMatch(viewerCardSource, /data-approval-state|exam-seat-dot|exam-viewer-approval/,
  'Read-only committee cards must not show approval-warning states or seat-status dots');
assert.match(html, /data-countdown-ring[\s\S]*?data-countdown-progress/,
  'Today exam timers must use circular SVG progress and a horizontal progress bar');
assert.doesNotMatch(html, /data-countdown-clock/,
  'Viewer timers must not show numeric countdown values');
assert.match(html, /function getExamViewerTodaySessions\(stageFilter = examViewerGradeFilter\)[\s\S]*?state\.examSchedule[\s\S]*?examViewerTodayKey/,
  'Today timers must be derived from the canonical exam schedule, independently from assigned committees');
assert.match(html, /function renderExamViewerTimerPanel\(sessions\)[\s\S]*?data-countdown-ring[\s\S]*?data-countdown-progress/,
  'The standalone today panel must render the circular gauge and horizontal progress bar');
assert.match(html, /session\.endAt && examViewerTimerLastNow < session\.endAt && now >= session\.endAt/,
  'The end-of-exam sound must compare normalized Muscat epoch timestamps');
assert.match(html, /id="exam-viewer-theme-toggle"/, 'Read-only viewer must allow switching between day and night themes');
assert.match(html, /applyTheme\(document\.body\.classList\.contains\("theme-light"\) \? "dark" : "light"\)/, 'Viewer theme toggle must reuse the existing theme persistence');
assert.match(html, /el\.dataset\.tone = Object\.prototype\.hasOwnProperty\.call\(styles, tone\)/, 'Sync status dot must follow the actual sync tone');

assert.match(html, /id="exam-cloud-last-sync"/, 'Admin header must show the last successful cloud sync time');
assert.match(html, /EXAM_CONTROL_LAST_SYNC_KEY = 'exam_control_last_cloud_sync_v1'/, 'Last cloud sync timestamp must use a separate local UI metadata key');
assert.match(html, /function formatExamCloudLastSync\(value\)[\s\S]*?timeZone: "Asia\/Muscat"/, 'Last sync time must display in Oman local time');
assert.match(html, /if \(tone === 'good'\) markExamCloudSyncSuccess\(\)/, 'Last sync time must update only after a successful cloud operation');

assert.match(html, /class="exam-command-header no-print/, 'Admin header must retain its root while using the new design class');
assert.match(html, /id="btn-run-algo"/, 'Distribution action must remain available');
assert.match(html, /id="btn-exam-refresh"/, 'Cloud refresh action must remain available');
assert.match(html, /id="btn-exam-download-local-recovery"/, 'Local recovery action must remain available');
assert.match(html, /id="hdr-peak-concurrent"/, 'Live peak concurrent committee counter must remain available');
assert.ok(html.includes("body,body button,body input,body select,body textarea{font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Noto Sans Arabic', Tahoma, Arial, sans-serif !important;"),
  'The document root, controls and Arabic text must all use the exact requested system font stack');
assert.doesNotMatch(html, /IBM Plex Sans Arabic|Tajawal|Cairo|Reem Kufi/,
  'Legacy Arabic font families must be removed from the Exam Control UI');
assert.doesNotMatch(html, /IBM Plex Sans Arabic|Tajawal|Cairo|Reem Kufi/,
  'Legacy Arabic font families must be removed from the Exam Control UI');
assert.doesNotMatch(html, /fonts\.googleapis\.com/,
  'Exam Control must not download the legacy Google Fonts family');
assert.match(html, /exam-viewer-card \{[\s\S]*?backdrop-filter: none !important/, 'Committee cards must use opaque surfaces without glass blur');
assert.match(html, /body:not\(\.theme-light\) #tab-teachers \.bg-sky-100\.text-sky-800\{background:#0c4a6e!important;color:#e0f2fe!important\}[\s\S]*?\.bg-emerald-100\.text-emerald-800\{background:#065f46!important;color:#ecfdf5!important\}[\s\S]*?\.bg-amber-100\.text-amber-800\{background:#92400e!important;color:#fffbeb!important\}[\s\S]*?\.bg-slate-100\.text-slate-700\{background:#334155!important;color:#f1f5f9!important\}[\s\S]*?\.bg-rose-100\.text-rose-800\{background:#9f1239!important;color:#fff1f2!important\}/, 'Teacher directory status chips must retain readable dark-theme foreground/background contrast');
assert.match(html, /\.exam-viewer-card\[data-grade-tone="grade9"\][\s\S]*?--stage-color:var\(--exam-g9\);--stage-color-soft:var\(--exam-g9-soft\)/,
  'Grade 9 committee cards must bind to the sapphire grade tokens');
assert.match(html, /\.exam-viewer-card\[data-grade-tone="grade10"\][\s\S]*?--stage-color:var\(--exam-g10\);--stage-color-soft:var\(--exam-g10-soft\)/,
  'Grade 10 committee cards must bind to the emerald grade tokens');
assert.match(html, /\.exam-viewer-card\[data-grade-tone="grade11"\][\s\S]*?--stage-color:var\(--exam-g11\);--stage-color-soft:var\(--exam-g11-soft\)/,
  'Grade 11 committee cards must bind to the bronze grade tokens');
assert.match(html, /\.exam-viewer-card\[data-grade-tone\] \.exam-viewer-card-accent\{background:linear-gradient\(180deg,var\(--stage-color\),var\(--stage-color-soft\)\)/,
  'Committee card accent bars must follow the selected grade tokens');
assert.match(html, /body\.theme-light #exam-viewer-root \.exam-viewer-card \{[\s\S]*?background: #FFFFFF !important/, 'Light-mode committee cards must use the specified white surface');
assert.match(html, /html\.exam-committees-viewer body #exam-viewer-root \.exam-viewer-card \{[\s\S]*?background: #111928 !important/, 'Dark-mode committee cards must avoid white or pastel surfaces');

for (const grade of ['all', 'grade9', 'grade10', 'grade11', 'grade12']) {
  assert.ok(html.includes('data-view-grade="' + grade + '"'), 'Missing grade filter ' + grade);
}
for (const period of ['all', 'today', 'tomorrow', 'range']) {
  assert.ok(html.includes('data-view-date="' + period + '"'), 'Missing date filter ' + period);
}
assert.match(html, /id="exam-viewer-date-from" type="date"/);
assert.match(html, /id="exam-viewer-date-to" type="date"/);
assert.match(html, /function examViewerDisplayDate\(value\)/, 'Day headings must show a readable date');
assert.match(html, /function renderExamViewer\(\)[\s\S]*?const byDate = new Map\(\)/, 'Viewer records must be grouped by exam date');
assert.match(html, /list\.innerHTML = todayTimerMarkup \+ Array\.from\(byDate\.values\(\)\)\.map\(function \(dayGroup, dayIndex\)/, 'Today timers must render independently before the day-group committee columns');
assert.match(html, /const gradeDefinitions = state\.examStages\.map\(function \(stage\)/, 'Viewer stage groups must be driven by the canonical stage registry');
for (const grade of ['grade9', 'grade10', 'grade11', 'grade12']) {
  assert.ok(html.includes('.exam-viewer-grade-section[data-grade-tone="' + grade + '"]'), 'Missing a distinct section theme for ' + grade);
  assert.ok(html.includes('.exam-viewer-card[data-grade-tone="' + grade + '"]'), 'Missing distinct committee card colors for ' + grade);
}
assert.match(html, /data-view-grade-section="' \+ grade\.key \+[\s\S]{0,100}data-grade-tone="' \+ grade\.tone/, 'Grade headings must render as separate sections');
assert.match(html, /exam-viewer-day-group \+ \.exam-viewer-day-group/, 'Separate exam days with a visible divider');
assert.match(html, /exam-viewer-grade-columns \{ display:grid; grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/, 'Desktop viewer must show four grade columns');
assert.ok(html.includes('@media (max-width: 1024px) {\n      .exam-viewer-grade-columns { grid-template-columns:repeat(2,minmax(0,1fr)); overflow:visible; }'), 'Tablet viewer must adapt to two grade columns');
assert.ok(html.includes('@media (max-width: 700px) {\n      body { background-attachment:scroll; }'), 'Mobile layout must have a dedicated compact breakpoint');
assert.ok(html.includes('width:clamp(54px,5vw,72px) !important;'), 'Desktop stage icons must scale up responsively');
assert.ok(html.includes('width:42px !important;height:42px !important;'), 'Mobile stage icons must shrink to fit compact screens');
assert.match(html, /linear-gradient\(120deg,#EAF2FF 0%,#F1EEFF 52%,#EBFBF6 100%\)/,
  'The default day theme must use the specified blue-violet-green gradient background');
assert.match(html, /id="modal-print-center"/, 'The dedicated print center must be present');
assert.doesNotMatch(html, /id="print-dropdown-menu"/, 'Print options must no longer be hidden in a dropdown');
for (const mode of ['all', 'single', 'range']) {
  assert.ok(officialPrintCenter.includes('<option value="' + mode + '"'), 'Missing official Print Center date mode ' + mode);
}
for (const kind of ['timetable', 'matrix', 'signature', 'hours', 'summary']) {
  assert.ok(officialPrintCenter.includes('data-official-print-kind="' + kind + '"'), 'Missing official print document ' + kind);
}
assert.ok(officialPrintCenter.includes('data-official-grade12-print'),
  'Grade 12 must remain a separate print output beside the five core documents');
assert.doesNotMatch(html, /data-print-action=|data-print-date-mode=|data-print-mode=/,
  'Legacy card-based print actions and date controls must not remain in the page');
assert.match(html, /function buildComprehensiveDailyPrintSection\(/, 'Comprehensive daily monitor sheet must exist');
assert.match(html, /function buildMonitorNamesPrintSection\(/, 'Monitor name-list sheet must exist');
assert.match(html, /function buildDetailedMonitorsPrintSection\(/, 'Detailed today monitor sheet must exist');
assert.match(html, /function dailyPrintGradeLabel\(grade\)[\s\S]*?state\.examStages/, 'Daily print labels must resolve custom stage names');
assert.match(html, /function sortDailyCommittees\(rows\)[\s\S]*?state\.examStages/, 'Daily print order must follow the configured stage registry');
assert.match(html, /const stageDefinitions = \(Array\.isArray\(state\.examStages\)[\s\S]*?buildGradePrintSection\(stage\.label/, 'Stage printouts must be generated from every configured stage');
assert.match(html, /container\.innerHTML = stagePrintSections/, 'Stage print mode must include custom stages');
assert.doesNotMatch(html, /container\.innerHTML = sec9 \+ sec10 \+ sec11/, 'Stage print mode must not be limited to the original three grades');
assert.match(html, /hideMeta: true/, 'Daily reports must omit distribution version and extraction timestamp');
assert.match(html, /daily-observer-second \{ border-top:1px dashed/, 'The second observer must be separated by a dashed line');
assert.match(html, /function checkPrintAllowed\(\)\s*\{[\s\S]*?return true;\s*\}/, 'Printing must remain unconditionally available regardless of readiness or stale-plan status');
assert.match(html, /function getPrintGateResults\(\)\s*\{[\s\S]*?return \[\];/, 'Legacy print-gate API must return no blocking gates');
const printAllowedStart = html.indexOf('function checkPrintAllowed()');
const printAllowedEnd = html.indexOf('function downloadRenderedPrintAreaPdf(', printAllowedStart);
const printAllowedSource = html.slice(printAllowedStart, printAllowedEnd);
assert.ok(printAllowedStart >= 0 && printAllowedEnd > printAllowedStart &&
  printAllowedSource.includes('return true;') &&
  !printAllowedSource.includes('gate.blocking') &&
  !printAllowedSource.includes('return false;'),
  'The print action guard itself must never block report opening or printing');
assert.match(html, /function executePrint\(mode, dailyDate = null\)/, 'Existing non-daily and timeline print actions must remain available');
assert.ok(html.includes('<col style="width:12%"><col style="width:21%"><col style="width:17%"><col style="width:33%"><col style="width:17%">'), 'Daily sheet must keep the subject column compact and observers wide');
assert.match(html, /direction:ltr; unicode-bidi:isolate/, 'Class code must preserve the grade-first visual order in RTL content');
assert.match(html, /function examViewerClassCode\(committee\)/);
assert.ok(html.includes('if (stage?.id === "grade9") return "9/"'), 'Ninth-grade committee labels must preserve the requested visible order, e.g. 9/1');
assert.ok(html.includes('function renderScheduleManager()'), 'The official schedule manager must render editable records');
assert.match(html, /const stageDefinitions = \(Array\.isArray\(state\.examStages\)[\s\S]*?buildGradePrintSection\(stage\.label/, 'Stage print reports must be generated from the canonical stage registry');
assert.match(html, /const stageOrder = new Map\(\(state\.examStages \|\| \[\]\)\.map/, 'Automatic committee distribution must use configured stage order');
assert.match(html, /function dailyPrintGradeLabel\(grade\)[\s\S]*?replace\(\/\^الصف/, 'Custom stage labels must not duplicate the word الصف');
assert.ok(html.includes('function getActiveCommittees()'), 'Committee generation must read the canonical schedule');
assert.ok(html.includes('state.examSchedule.filter(ex => ex.stageId === stage.id)'), 'Custom stages must be consumed by committee generation');
assert.ok(html.includes('data-view-grade="all"'), 'Viewer must retain an all-stages filter');
assert.match(html, /function getExamViewerRecords\(\)[\s\S]*?getActiveCommittees\(\)\.map[\s\S]*?inv1: assignment && assignment\.inv1 \? assignment\.inv1 : null[\s\S]*?inv2: assignment && assignment\.inv2 \? assignment\.inv2 : null/,
  'Read-only viewer must render the complete scheduled committee list and attach monitor names only when assigned');
assert.doesNotMatch(html, /if \(!inv1\?\.id \|\| !inv2\?\.id \|\| inv1\.id === inv2\.id\) return records/,
  'Vacant or duplicate monitor seats must never hide a scheduled committee from the viewer');
assert.ok(html.includes('item.inv1 && item.inv1.name ? item.inv1.name : "لم يُعيّن بعد"') &&
  html.includes('item.inv2 && item.inv2.name ? item.inv2.name : "لم يُعيّن بعد"'),
  'The redesigned viewer must clearly label vacant monitor seats');
assert.match(html, /function openExamViewerCommittee\(uid\)[\s\S]*?exam-viewer-modal-inv1[\s\S]*?exam-viewer-modal-inv2/, 'Committee details must show both invigilators');
assert.match(html, /const readOnly = EXAM_COMMITTEES_VIEWER_MODE \|\| examCloudAccess\?\.canManage !== true/, 'Viewer must remain read-only for administrators too');
assert.match(html, /examCloudAccess\.canManage && !EXAM_COMMITTEES_VIEWER_MODE/, 'Viewer must skip local recovery');
assert.match(html, /examCloudAccess\.canManage === true && !EXAM_COMMITTEES_VIEWER_MODE/, 'Viewer must skip legacy import');
assert.match(html, /if \(EXAM_COMMITTEES_VIEWER_MODE\)[\s\S]*?setupExamViewer\(\)[\s\S]*?return;/, 'Viewer boot must exit before admin dashboard initialization');

assert.match(integration, /title: 'الاختبارات النهائية'/, 'Home card must be a viewing entry');
assert.match(integration, /exam-command\.html\?mode=viewer/, 'Home card must open the read-only view');
assert.doesNotMatch(integration, /function installAdminCard|title:\s*['"]كنترول الاختبارات النهائية['"]/, 'The former Control Panel shortcut must not be installed');
assert.doesNotMatch(integration, /installTeacherPermissionPanel/, 'Exam permissions must use the main beneficiary editor');
assert.match(html, /id="exam-viewer-control-button"[\s\S]*?exam-command\.html\?mode=admin/, 'The control icon must live inside the Final Exams page');
assert.match(html, /requestedAdminMode[\s\S]*?access\.can_manage !== true/, 'The admin URL must require the server-side control permission');
assert.match(index, /id="perm_p_examFinalView"/, 'The normal final-exam viewing permission must be in the teachers editor');
assert.match(index, /id="perm_p_examFinalControl"/, 'The final-exam control permission must be in the teachers editor');
assert.match(index, /id="examFinalFreezePanel"/, 'Freeze controls must be placed under Alerts');
assert.doesNotMatch(index, /id="examFinalSecurityPanel"/, 'Exam reset controls must not remain in the school Security panel');
assert.match(html, /id="tab-security"/, 'Independent Exam Control security tools must live in the module Security tab');
assert.match(html, /id="btn-exam-reset-schedule"/, 'Schedule reset must be available in the isolated Exam Control module');
assert.match(html, /id="btn-exam-reset-observers"/, 'Observer reset must be available in the isolated Exam Control module');
assert.match(html, /examCloudAccess\?\.isGeneralAdmin === true/, 'Only the general system administrator may open module security tools');
assert.match(index, /exam-control-integration\.js\?v=20261225-five-minute-home-access-poll-1/);
assert.match(serviceWorker, /const CACHE_NAME = ['"]abudujana-app-v[0-9]+['"]/);
assert.match(serviceWorker, /exam-control-integration\.js\?v=20261225-five-minute-home-access-poll-1/);

const start = html.indexOf('<div id="exam-viewer-root"');
const end = html.indexOf('<!-- Modal: Generic Confirmation Guard', start);
assert.ok(start >= 0 && end > start, 'Viewer markup must be a standalone body section');
const viewerMarkup = html.slice(start, end);
assert.doesNotMatch(viewerMarkup, /btn-run-algo|btn-clear-teachers|btn-preset|data-g11-all|data-g11-none|data-comm-pick/, 'The viewer must not expose committee editing or admin controls');


assert.ok(html.includes("function classifySchoolDepartment(raw)"), 'School staff must be classified by department');
assert.ok(html.includes("function parseBulkLines(text, defaultNat)"), 'Manual teacher entry must use a shared parser');
assert.ok(html.includes("directoryGroupLabel: safeClassification.groupLabel"), 'Manual entries must retain their inferred job-title group');
assert.ok(html.includes("groupId: 'career'") && html.includes("groupId: 'school-systems'") && html.includes("groupId: 'science-lab-tech'"), 'Career guidance, school systems and science lab technicians must be classified separately');
assert.ok(html.includes('id="bulk-omani"') && html.includes('id="bulk-expat"'), 'Separate nationality entry areas must remain available');
assert.ok(["groupId: 'science-physics'","groupId: 'science-chemistry'","groupId: 'science-biology'","groupId: 'science-unclassified'","groupId: 'social'","groupId: 'math'","groupId: 'activities-life-skills'","groupId: 'activities-it'","groupId: 'activities-sports'"].every(value => html.includes(value)), 'Each science specialty, social studies, mathematics and activity department must have a distinct safe group');
assert.ok(html.includes("/ادار|admin/.test(v)"), 'Administration staff must be excluded from invigilation import after Arabic token normalization');
assert.ok(html.includes("(test|تست)"), 'Test accounts must be excluded from the school directory import');
assert.ok(html.includes("getBlockedKeys(subject, directoryGroup)"), 'Subject restrictions must use the imported department group');
for (const blockedSubject of ['هذا وطني','الحضارة الإسلامية','الرياضيات الأساسية','الرياضيات المتقدمة','تقنية المعلومات','الرياضة المدرسية','الفنون التشكيلية','المهارات الموسيقية','المهارات الحياتية']) {
  assert.ok(html.includes(blockedSubject), 'Missing subject conflict rule for ' + blockedSubject);
}
assert.ok(html.includes("return ['المهارات الحياتية','تقنية المعلومات','الرياضة المدرسية','الفنون التشكيلية','المهارات الموسيقية']"), 'Life-skills teachers must be blocked from their own subject and the four activity subjects');
assert.ok(html.includes("if (group === 'activities-life-skills' || normalizedSubject === 'المهارات الحياتية') return ['المهارات الحياتية','تقنية المعلومات','الرياضة المدرسية','الفنون التشكيلية','المهارات الموسيقية']"), 'Life-skills must retain its own conflict and be excluded from the four activity subjects');
assert.ok(html.includes("function normalizeTeacherExamSubject(value)") && html.includes("if (token.includes('مهارات') && token.includes('حياتي')) return 'المهارات الحياتية';") && html.includes("return raw.replace(/\\s+/g, ' ').trim();"), 'Legacy life-skills and Arabic spelling variants must normalize without changing stored records');
assert.ok(html.includes("normalizeTeacherExamSubject(t.subject||'غير محدد (يراقب الكل)')!==subjVal"), 'Teacher subject filters must recognize legacy life-skills records under the standalone specialty');
assert.ok(html.includes("const rawSubject=normalizeTeacherExamSubject(t.subject||'غير محدد (يراقب الكل)')") && html.includes("subject=rawSubject==='العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)'"), 'Teacher rows must display legacy combined science records as unclassified until reviewed');
assert.ok(html.includes("const subject = normalizeTeacherExamSubject(") && html.includes("const isLifeSkills = subject === 'المهارات الحياتية';"), 'Teacher department cards must group legacy life-skills records into the independent section while resolving outdated science specialties');
assert.ok(html.includes("groupLabel: 'معلمو المهارات الحياتية', subject: 'المهارات الحياتية'"), 'School import must expose life-skills as a distinct teacher department');
assert.ok(html.includes("'المهارات الحياتية': ['activities-life-skills']") &&
  html.includes("'activities-life-skills': { label: 'معلمو المهارات الحياتية', matchSubjects: ['المهارات الحياتية']") &&
  html.includes("if (group === 'activities-life-skills' || normalizedSubject === 'المهارات الحياتية') return ['المهارات الحياتية','تقنية المعلومات','الرياضة المدرسية','الفنون التشكيلية','المهارات الموسيقية']"),
  'Life-skills must map to a standalone release group and preserve its own subject/activity conflict restrictions');
assert.ok(html.includes("async function readSchoolTeacherDirectory()") && html.includes("indexedDB.open('abuDujanaOffline')") && html.includes("transaction('state','readonly')"), 'School directory must be read from the local snapshot only');
const directoryReader = html.slice(html.indexOf('async function readSchoolTeacherDirectory()'), html.indexOf('function stableSchoolTeacherId('));
assert.ok(directoryReader.includes('indexedDB.databases()') && directoryReader.includes("indexedDB.open('abuDujanaOffline')") && directoryReader.includes('onupgradeneeded') && directoryReader.includes('req.transaction?.abort()'), 'School directory import must abort a version-upgrade race and never create or upgrade the school database');
assert.ok(directoryReader.includes("classifySchoolDepartment([subjectHint,category,name].filter(Boolean).join(' '))") && directoryReader.includes("getTeacherDirectorySubjectClassification(subjectHint)"), 'School import must honor explicit subject hints before broad category and account-name classification');
assert.ok(html.includes('id="btn-import-school-teachers"'), 'The explicit read-only school directory import action must exist');
assert.ok(html.includes('data-row-name='), 'Imported teacher names must be editable inside the exam control');
assert.ok(html.includes('value="غير محدد"'), 'Unknown nationality must be reviewable');
assert.ok(html.includes("const allTeachers = [...state.teachers.omani, ...state.teachers.expat];"), 'Every retained teacher must enter the workload fairness pool, including provisionally unclassified names');
assert.ok(html.includes('function computeDailyStaffRequirement(committees)'), 'Staffing needs must be derived from all active committees and distinct stages in each period');
assert.ok(
  html.includes('const actualExamDates = [...new Map((state.examSchedule || [])') &&
  html.includes("const selectedDates = [...new Set(Array.from(document.querySelectorAll('[data-exc-date]:checked'))") &&
  html.includes("filter(date => actualDates.has(date))"),
  'Teacher exceptions must be selected and saved only against actual scheduled exam dates, not a fabricated/static date list'
);

assert.ok(
  html.includes('btn-bulk-exclude-monitoring') &&
  html.includes('استثناء المعلم من المراقبة في أيام محددة') && html.includes('تُضاف الأيام المختارة إلى استثناءات المعلمين المحددين') &&
  html.includes('state.editingExcuseTeacherIds = selectedIds') &&
  html.includes('targets.forEach(teacher => {') && html.includes('state.editingExcuseBulk') && html.includes('teacher.excludedDates = state.editingExcuseBulk') &&
  html.includes('const actualDates = new Set((state.examSchedule || []).map(item => dayKey(item.date)).filter(Boolean));') &&
  html.includes('const releaseEntries=getTeacherGroupGradingReleaseEntries(group,monitoringModel.gradingReleaseRows)') &&
  html.includes("أيام التفريغ للتصحيح: لم يعتمد تفريغ جماعي لهذه المادة بعد") &&
  html.includes('استثناء فردي (${exc})') &&
  !html.includes('dayBadges=group.teachers.flatMap'),
  'Managers must be able to save real-date exceptions on individual teacher records while department headings show only bulk subject correction-release dates'
);

assert.ok(!html.includes('requiredStandby') && !html.includes('buildStandbyPlan'), 'Daily staffing requirements must contain committee seats only, with no reserve quota or allocator');
assert.ok(
  distributionManager.includes("['grade9', 'grade10', 'grade11', 'grade12']") &&
  distributionManager.includes('يحدد مدير النظام عدد المراقبين لكل لجنة في الصفوف 9–12'),
  'Per-date monitor seat settings must be available for grades 9, 10, 11 and 12'
);
assert.ok(
  html.includes('id="edm-pre-distribution-settings"') &&
  html.includes('data-pre-open-teacher-exceptions') &&
  distributionManager.includes("document.querySelector('[data-tab=\"teachers\"]')?.click()") &&
  distributionManager.includes('function stageExamDates(stageId)') &&
  distributionManager.includes('function renderPreDistributionSettings()') &&
  distributionManager.includes('async function applyPreDistributionStage(stageId)') &&
  distributionManager.includes("scope === 'all' ? allDates") &&
  distributionManager.includes("scope === 'some'"),
  'Pre-distribution settings must apply one or two monitors to all real exam dates or only manager-selected dates for each grade'
);

const manualFloorConflictStart = distributionManager.indexOf('function floorMonitorConflict(');
const manualFloorConflictEnd = distributionManager.indexOf('function renderFloorMonitorAssignments(', manualFloorConflictStart);
const manualFloorConflictPolicy = distributionManager.slice(manualFloorConflictStart, manualFloorConflictEnd);
assert.ok(
  distributionManager.includes('const candidates = floorRoster.filter(teacher =>') &&
  distributionManager.includes('!floorMonitorConflict(teacher.id, date, periodId, group, list || [], groups)') &&
  distributionManager.includes('left.hours - right.hours') &&
  distributionManager.includes('لا يُشترط توافق تخصص المعلم مع مادة الاختبار') &&
  distributionManager.includes('لا يعيّن النظام أحداً تلقائياً') &&
  manualFloorConflictStart >= 0 && manualFloorConflictEnd > manualFloorConflictStart &&
  !manualFloorConflictPolicy.includes('ConstraintValidator.isSubjectConflict'),
  'Manual floor-monitor options must include eligible teachers regardless of exam subject, sort by lower actual workloads, and never auto-assign anyone'
);

assert.ok(
  officialPrintCenter.includes('font-size:6.2pt') &&
  officialPrintCenter.includes('om-floor-monitor'),
  'Printed floor-monitor labels must be visually smaller than primary duty text'
);

assert.ok(
  html.includes('monitorNationalityByStageDate') &&
  html.includes('validMonitorNationalityByStageDate') &&
  html.includes('function getRequiredMonitorNationality(committee)') &&
  html.includes('يجب أن يكون المراقب الوحيد') &&
  allocation.includes('const requiredNationality = getRequiredMonitorNationality(committee)') &&
  allocation.includes('blockedByNationality: requiredNationality') &&
  allocation.includes('requiredNationality: requiredNationality || null') &&
  distributionManager.includes('data-pre-nationality') &&
  distributionManager.includes('nationalityCounts[\'عماني\']') &&
  distributionManager.includes('nationalityCounts[\'وافد\']') &&
  html.includes("nationality === 'عماني' || nationality === 'وافد'"),
  'A selected Omani/expatriate one-monitor policy must persist, filter allocation candidates and be validated before approval'
);

assert.ok(
  distributionManager.includes('const existingMonitors = [item.inv1, item.inv2].filter(Boolean)') &&
  distributionManager.includes('existingMonitors.find(monitor => monitor.externalManual !== true') &&
  distributionManager.includes('pendingSeatOnlyViolations'),
  'Changing a one-monitor nationality policy must retain only a matching confirmed teacher or leave the seat explicitly pending reallocation without approving a mismatched assignment'
);
assert.ok(
  distributionManager.includes('const isSeatVacancyViolation = message =>') &&
  distributionManager.includes('/^نقص المراقب الأول في /.test(String(message))') &&
  distributionManager.includes('!isSeatVacancyViolation(message)'),
  'Removing a monitor must be allowed as an explicit vacancy and mark the distribution incomplete rather than being rolled back as a hard conflict'
);


assert.ok(
  html.includes('resultingWorkloadGap') &&
  html.includes('outgoingAfterHours') &&
  html.includes('incomingAfterHours') &&
  html.includes('مرتب حسب أقل فارق نصاب بعد التبادل'),
  'Duty-exchange recommendations must rank eligible swaps by the resulting actual workload gap'
);

assert.ok(
  html.includes('const currentDutyHours = Number.isFinite(currentStart) && Number.isFinite(currentEnd) && currentEnd > currentStart') &&
  html.includes('(currentEnd - currentStart) / 60') &&
  html.includes('تعذر حساب نصاب الساعات الفعلي') &&
  !html.includes('Number(current.hours)'),
  'Swap workload ranking must use the real scheduled duration and must not substitute missing durations with zero'
);

const refinementStart = allocation.indexOf('Pass 5 (final 2-Opt-style / Pass 3B local refinement)');
const refinementEnd = allocation.indexOf('// Final nationality repair', refinementStart);
const refinementSource = allocation.slice(refinementStart, refinementEnd);
assert.ok(refinementStart >= 0 && refinementEnd > refinementStart &&
  !/standbyEligibleByPeriod|minimumStandbyToPreserve|standbyCountByPeriod/.test(refinementSource),
  'Final fairness refinement must optimize core committee seats without making optional reserve coverage a required seat');
assert.ok(html.includes('const minimumDailyMonitorStaff = Math.max(0, ...dailyRequirement.details.map(item =>') && html.includes('Number(item.minimumTeachers ?? item.requiredSeats ?? 0)') && !html.includes('Number(item.committeeCount || 0) * 2'), 'The hard roster check must use committee monitor seats only');
assert.ok(html.includes('Coverage pass: if the roster is smaller than the available monitor slots'), 'Every retained teacher must receive a first assignment when enough committee slots exist');
assert.ok(html.includes('if (unassignedCount) notices.push(unassignedCount + \' معلم لم يحصل على تكليف مراقبة بعد\')') && html.includes('reviewNote.textContent = notices.length ? notices.join'), 'Unassigned retained teachers must remain visible as a review notice rather than being silently omitted');
assert.ok(html.includes("function pickDeterministic(pool, c, excludeId, pairedTeacher = null)") &&
  html.includes("Prefer an opposite confirmed nationality for the second seat whenever one is eligible.") &&
  html.includes("if (oppositeA !== oppositeB) return oppositeA ? -1 : 1;") &&
  !html.includes("const oppositeNationalityPool = nationality =>"),
  'A confirmed opposite nationality must be preferred for the second seat, with fairness fallback when unavailable');
assert.ok(html.includes('const eligibleCandidates = roster.filter(t =>') &&
  html.includes('const candidatePool = ordinaryCandidates.length ? ordinaryCandidates : eligibleCandidates;') &&
  html.includes("const scienceBlockedKeys = !isScienceTeacher ? null") &&
  html.includes("[ownScienceSubject,'العلوم البيئية','غير محدد (يلزم تحديد التخصص)']") &&
  html.includes('function isExamCrossScienceFallbackCandidate(teacher, committee)') &&
  html.includes('oppositeCandidates.map(t => t.name).join(\'، \')') &&
  !html.includes('violations.push(`توجد فئة مقابلة متاحة ويجب جعل اللجنة مختلطة الجنسية:'), 'Nationality diagnostics must use the same ordinary/fallback candidate pool as allocation and remain non-blocking');
assert.ok(html.includes("const progress = activeDates.length ? (curDayIdx + 1) / activeDates.length : 1;"), 'The allocator must spread workload progressively across the full exam window');
assert.ok(!html.includes('standbyRank') && !allocation.includes('standby'), 'Committee fairness must not rank or reserve standby teachers');
assert.ok(html.includes("function buildGrade12FairAllocationPlan(coreCommittees, grade12Source, roster, releaseMap, coreTeacherStats, sharedGroups = [])") &&
  html.includes("const targetHours = targetValues[q3Index] || 0") &&
  html.includes("const projected = baseHours + Math.max(0, Number(committee.hours) || 0)") &&
  html.includes("const distance = Math.abs(projected - targetHours)") &&
  html.includes("eligibleIdsByUid") &&
  html.includes("candidateCounts") &&
  html.includes("belowTargetRecipients") &&
  html.includes("aboveTargetRecipients") &&
  html.includes("balanceWarnings") &&
  html.includes("Grade12Balancer: Object.freeze({ plan: (core, source, roster, releaseMap, coreStats, groups = []) => buildGrade12FairAllocationPlan(core, source, roster, releaseMap, coreStats, groups) })") &&
  html.includes("groupPreferencePenalty") &&
  html.includes("state.sharedMonitoringGroups || []") &&
  html.includes("buildGrade12RebalancePlan()") &&
  html.includes("const grade12ReleasePlan = grade12Source.length") &&
  html.includes("? ConstraintValidator.buildReleaseMap(") &&
  html.includes("grade12ReleasePlan.releaseMap || releaseMap") &&
  html.includes("await persistDutyEditAtomically(snapshot)") &&
  distributionManager.includes("grade12BalanceWarningsHtml"),
  'Paid Grade 12 allocation must use the previous upper-quartile core-hours target while retaining release-map parity, diagnostics and atomic-save safeguards');
assert.ok(html.includes("تبادل مع لجنة في يوم آخر أو لجنة أخرى") &&
  !html.includes("const sameDayOverlap = normalizeExamDutyDate(other.date) === normalizeExamDutyDate(current.date)") &&
  !html.includes("const sameDayOverlap = normalizeExamDutyDate(other.date)") &&
  html.includes("getDutyExchangeEligibilityError(incoming, current, other.uid, currentPartner)") &&
  html.includes("function sameDayCommitteeExchangeIssue(") &&
  !html.includes("normalizeExamDutyDate(current.date) === normalizeExamDutyDate(other.date) && examDutyTimesOverlap(current, other)") &&
  !html.includes("if (other.uid === current.uid ||"),
  'Duty exchange must offer committee candidates across dates, allow reciprocal same-day atomic swaps, and reject only residual eligibility conflicts with remaining duties');
assert.ok(html.includes("function getMonitorReplacementEligibilityIssues(teacher, committee, releasedUid = null, partner = null)") &&
  html.includes("if (!teacherCanMonitorExamStage(teacher, committee.stageId || committee.grade))") &&
  html.includes("if (!isGrade12CommitteeRecord(committee) && isCoreTeacherUnavailableOnDate(teacher, committee.date, releasedUid))") &&
  !html.includes("ConstraintValidator.isFloorMonitorConflict(teacher, committee, getActiveCommittees())") &&
  html.includes("if (isGrade12CommitteeRecord(committee) && (state.assignments || []).some(item =>") &&
  html.includes("لا يجوز تكليف المعلم بأكثر من لجنة واحدة في الصف الثاني عشر طوال فترة الاختبارات."),
  'Manual replacement eligibility must use the shared school directory and respect same-day and one-paid-duty constraints without consuming the independent floor-monitor registry');
assert.ok(html.includes("function isTeacherAssignedToGrade12OnDate(teacherId, date, exceptUid = null)") &&
  html.includes("function isTeacherAssignedToAnyGrade12(teacherId)") &&
  html.includes("return isTeacherAssignedToGrade12OnDate(teacher.id, date, exceptUid)") &&
  html.includes("لا يجوز تكليف المعلم ${teacher?.name || teacherId} بأكثر من لجنة واحدة في الصف الثاني عشر طوال فترة الاختبارات."),
  'Grade 12 must enforce one paid committee per teacher while core availability remains date-scoped');
assert.ok(html.includes("String(item.uid) !== String(releasedUid || '')") &&
  html.includes("isGrade12CommitteeRecord(item)") &&
  html.includes("لا يجوز تكليف المعلم بأكثر من لجنة واحدة في الصف الثاني عشر طوال فترة الاختبارات."),
  'Grade 12 manual replacement must enforce one paid Grade 12 committee per teacher across the exam period');
assert.ok(html.includes("!hasSameDay(teacherMap[teacher.id], c)"), 'A teacher must never be assigned to two committees on the same day');
assert.ok(html.includes("ممنوع تكليف المعلم بأكثر من لجنة في اليوم نفسه"), 'Independent validation must reject every same-day double assignment');
assert.ok(html.includes("ممنوع تكليف ${inv.name} بالمراقبة في يوم تصحيح مادته"), 'Next-day correction release must be a hard assignment constraint');
assert.ok(html.includes("if (!validation.ok) return { ok: false, error:"), 'The allocator must reject a result that fails independent validation');
assert.ok(html.includes('if (reviewCount) notices.push(reviewCount + \' ملاحظة تتطلب تأكيد بيانات الجنسية أو التخصص قبل الطباعة\')') && html.includes('if (unassignedCount) notices.push(unassignedCount + \' معلم لم يحصل على تكليف مراقبة بعد\')'), 'Unconfirmed teacher data and unassigned teachers must remain visible as report review notices');
assert.ok(!html.includes('standbyShortages') && !html.includes('نقص احتياط'), 'No reserve shortage metric may remain in distribution reports');
assert.ok(html.includes('function getPrintGateResults()') && html.includes('Printing is intentionally unconditional') && html.includes('return [];'), 'No report warning or readiness issue may create a print-blocking gate');
assert.ok(html.includes('state.gradingReleaseDecisions') && html.includes("decision?.status === 'release'") && html.includes("decision?.status === 'none'") && html.includes("String(decision.date || '')"), 'Correction release must follow an explicit per-exam, per-subject, per-stage administrator date or no-release decision');
assert.doesNotMatch(html, /const assignedIdx = examDayIdx \+ 1;/, 'Correction release must never be auto-assigned to the next exam day');
assert.ok(!html.includes('usedStandbyByDate') && !html.includes('standbyRank') && !html.includes('buildStandbyPlan'), 'No automatic standby candidate pool or assignment algorithm may remain');



assert.ok(distributionManager.includes('floorMonitorAssignments') &&
  distributionManager.includes('data-edm-floor-monitor') &&
  distributionManager.includes('مراقبو الدور') &&
  !distributionManager.includes('saveStandbyManualAssignment'),
  'Floor monitors must be selected manually and persisted only through the independent floor-monitor assignment records');
assert.ok(html.includes("t.classificationNeedsReview = group.groupId === 'unclassified'"), 'Bulk subject assignment must update the teacher classification gate as well as the displayed subject');
assert.ok(html.includes("notInLatestSchoolDirectory:true") && html.includes("old.filter(t=>!names.has(normalizeTeacherDirectoryName(t.name)))"), 'Previously imported staff must be retained for exam history when absent from a later school import');
assert.ok(["groupId: 'science-physics'","groupId: 'science-chemistry'","groupId: 'science-biology'","groupId: 'science-unclassified'","groupId: 'activities-life-skills'","groupId: 'activities-it'","groupId: 'specialists'","groupId: 'career'","groupId: 'science-lab-tech'"].every(value => html.includes(value)), 'School science specialties, life-skills, specialists, career guidance and technical staff must be classified');
assert.ok(html.includes("const rows=[...(schoolDb.teachers||[])]"), 'Only teacher accounts may be imported, not custom users');
assert.ok(!html.includes('id="btn-clear-teachers"') && !html.includes('id="btn-delete-all-teachers"'), 'Bulk deletion must be removed from the teacher management area');
assert.ok(html.includes("انتقلت أدوات تصفير الاختبارات إلى تبويب أمان الكنترول"), 'The legacy destructive URL must no longer execute a reset');
assert.ok(html.includes("executeExamControlReset('schedule')") || html.includes("executeExamControlReset(kind)"), 'Schedule reset handler must live in the isolated Exam Control module');
assert.ok(html.includes("reset_exam_schedule") && html.includes("reset_exam_observers"), 'Both isolated server reset actions must remain available in module security');
assert.doesNotMatch(index, /examControlResetAction|reset_exam_schedule|reset_exam_observers/, 'The school app must not expose destructive Exam Control reset handlers');
assert.doesNotMatch(integration, /resetExamControlData|examControlResetAction/, 'The school app integration must not expose destructive Exam Control reset handlers');
assert.doesNotMatch(index, /securityAction=clearExamTeachers/, 'The old direct deletion link must be retired');


assert.ok(html.includes('id="t-filter-subject"') && html.includes('id="t-filter-excuse"'), 'Teacher filter bar must expose subject and excuse-day filters');
assert.match(html, /function getFilteredTeachersList\(\)[\s\S]*?excluded\.includes\(excuseVal\)/, 'Excuse-day filter must filter by the selected actual exam date');
assert.doesNotMatch(html, /id="btn-preset-70-70"|id="btn-reset-teachers"|makeSampleTeachers\(70, 70\)|makeSampleTeachers\(45, 25\)/, 'Destructive demo presets must be removed');
assert.match(html, /body\.theme-light #exam-viewer-root \.exam-viewer-filter/, 'Viewer filters must have explicit high-contrast light-theme styling');
assert.match(html, /body\.theme-light #tab-teachers #teacher-group-overview>section/, 'Teacher department cards must have explicit light-theme text and background contrast');
assert.ok(integration.includes("querySelectorAll('[id=\"' + HOME_CARD_ID + '\"]')"), 'Home exam card installation must remove duplicate instances');
assert.ok(integration.includes("getElementById(ADMIN_CARD_ID)?.remove()"), 'The former Control Panel shortcut must be retired from the dashboard flow');


/* Date-only schedule transfer and live-timeline safeguards. */
assert.match(html, /schemaVersion: 7/,
  'Removing schedule emergency controls must not force a schema-version migration');
assert.doesNotMatch(html, /temporalFrozenDates|isExamScheduleDateTemporallyFrozen|isExamCommitteeTemporallyFrozen|hasFrozenScheduleEditorChanges|examEmergency/,
  'Schedule-specific emergency previews and temporal freezes must be fully removed from the Exam Control module');
assert.match(html, /function isOnlyScheduleDateChanged\(/,
  'The schedule editor must detect when only exam dates have changed');
assert.match(html, /async function applyDateOnlyScheduleChange\(/,
  'Date-only edits must use a dedicated transfer path without re-running the allocator');
assert.match(html, /const savedByUid = new Map\(previousAssignments\.map\(item => \[item\.uid, item\]\)\)/,
  'Previously assigned monitors must be carried by stable committee UID when a date moves');
assert.ok(html.includes('const oldPeriodGroups = getExamPeriodGroups(previousCommittees)'), 'Date-only transfers must resolve the original exam period');
assert.ok(html.includes('state.floorMonitorAssignments = migratedFloorAssignments'), 'Manual floor-monitor assignments must move with a date-only schedule change');
assert.match(html, /isMonitorSeatPinned\(cLow, lowRole\)/,
  'Ordinary allocation must continue preserving the exact manually pinned monitor seat');
assert.match(html, /isMonitorSeatPinned\(cHigh, highRole\)/,
  'Ordinary allocation must continue preserving the other exact manually pinned monitor seat');

/* Immediate schedule-conflict feedback must be side-effect-free and enforced again on save. */
assert.match(html, /function getScheduleEditorConflicts\(\)[\s\S]*?state\.examSchedule = candidateSchedule[\s\S]*?findScheduleConflicts\(getActiveCommittees\(\)\)[\s\S]*?finally\s*\{\s*state\.examSchedule = originalSchedule/,
  'Schedule conflict detection must evaluate a temporary copy and always restore canonical state');
assert.match(html, /function updateScheduleConflictFeedback\(\)[\s\S]*?saveButton\.disabled = true[\s\S]*?scheduleConflict/,
  'Immediate conflicts must disable the official schedule save action and expose a visible warning');
assert.match(html, /schedule-exam-rows'\)\.addEventListener\('input'[\s\S]*?updateScheduleConflictFeedback\(\)/,
  'Schedule conflicts must be checked while fields are being edited');
assert.match(html, /schedule-exam-rows'\)\.addEventListener\('change'[\s\S]*?updateScheduleConflictFeedback\(\)/,
  'Schedule conflicts must be checked again after field changes are committed');
assert.match(html, /function saveScheduleManager\(\)[\s\S]*?getScheduleEditorConflicts\(\)[\s\S]*?تعذر حفظ الجدول لوجود تعارض زمني[\s\S]*?captureScheduleEditorRows\(\)/,
  'The official save handler must block conflicting schedules before mutating the canonical schedule');


assert.match(html, /function renderScheduleManager\(\)[\s\S]*?updateScheduleConflictFeedback\(\)/,
  'The schedule renderer must recheck conflicts after every view refresh');
assert.match(html, /applyG11ScheduleField\(field, false\);[\s\S]*?updateScheduleConflictFeedback\(\)/,
  'Grade 11 and Grade 12 subject, time and group edits must trigger immediate conflict feedback');
assert.match(html, /function isOnlyScheduleDateChanged\(/,
  'Normal schedule editing must identify a date-only change without the emergency rescheduling workflow');


assert.match(html, /schedule-exam-rows'\)\.addEventListener\('change'[\s\S]*?\[data-field="stageId"\][\s\S]*?updateScheduleConflictFeedback\(\)/,
  'Changing an exam stage must immediately recheck committee collisions before saving');


/* Teacher workload extremes and optimizer details are computed from live assignment metrics. */
assert.match(html, /id="results-fairness-extremes"/,
  'Results must include the factual highest/lowest workload panel');
for (const id of ['results-top-hours','results-bottom-hours','results-top-days','results-bottom-days']) {
  assert.ok(html.includes('id="' + id + '"'), 'Missing workload ranking container ' + id);
}
assert.match(html, /function renderResults\(\)[\s\S]*?assignedStats = stats\.slice\(\)\.sort/,
  'Workload hour rankings must derive from actual teacher statistics');
assert.match(html, /const byDays = stats\.slice\(\)\.sort/,
  'Workload day rankings must derive from actual teacher duty-day sets');
assert.ok(html.includes("state.pendingDistributionProposal = {") &&
  html.includes("optimizationDiagnostics: bestResult.optimizationDiagnostics || null") &&
  html.includes("grade12Diagnostics: grade12Plan.diagnostics") &&
  html.includes("grade12Balance: proposal.grade12Diagnostics || null") &&
  html.includes("No assignment, version, audit log, official schedule or storage write is"),
  'The preview must retain core and paid Grade 12 diagnostics in a pending proposal and apply them only after explicit approval');
assert.match(html, /acceptedExchangeCount/,
  'Pass 5 must report the actual number of accepted pairwise exchanges');
assert.match(html, /lastAcceptedExchangeType/,
  'Pass 5 must describe the type of its last accepted swap');
assert.match(html, /acceptanceRule:/,
  'Pass 5 must expose its non-regression acceptance criteria');
assert.match(html, /results-optimization-note/,
  'The results panel must display the optimizer diagnostics to the administrator');


assert.match(html, /empty\.classList\.toggle\("hidden", records\.length > 0 \|\| Boolean\(todayTimerMarkup\)\)/,
  'A schedule-only today timer must not be accompanied by an empty or vacancy message');
assert.match(html, /const showTodayTimers = !examViewerSearchQuery\.trim\(\)/,
  'Today timers must not clutter a teacher/subject search result');


assert.match(html, /body\.theme-light #tab-home \.stage-card\[data-stage="grade9"\] h3,[\s\S]*?color:#1D4ED8/,
  'Grade 9 home-card titles must use the sapphire brand tone in the light theme');
assert.match(html, /body\.theme-light #tab-home \.stage-card\[data-stage="grade10"\] h3,[\s\S]*?color:#047857/,
  'Grade 10 home-card titles must use the emerald brand tone in the light theme');
assert.match(html, /body\.theme-light #tab-home \.stage-card\[data-stage="grade11"\] h3,[\s\S]*?color:#92400E/,
  'Grade 11 home-card titles must use the bronze brand tone in the light theme');
assert.match(html, /#tab-home \.stage-card\[data-stage="grade12"\]/,
  'Grade 12 must have a dedicated visual tone on the home card');
assert.match(html, /body\.theme-light #tab-home \.stage-card\[data-stage="grade12"\] h3,[\s\S]*?color:#0B192C/,
  'Grade 12 must use navy and gold rather than the default blue identity');
assert.match(html, /body:not\(\.theme-light\) #tab-home \.stage-card\[data-stage="grade12"\],[\s\S]*?linear-gradient\(145deg,#0B192C/,
  'Grade 12 dark home card must use navy with gold accents');


assert.match(html, /body\.theme-light:not\(\.exam-committees-viewer\)\{[\s\S]*?linear-gradient\(120deg,#EAF2FF 0%,#F1EEFF 52%,#EBFBF6 100%\)!important/,
  'The actual light-mode app canvas must use the requested three-color gradient after all legacy overrides');
assert.match(html, /html\.exam-committees-viewer body\.theme-light\{[\s\S]*?linear-gradient\(120deg,#EAF2FF 0%,#F1EEFF 52%,#EBFBF6 100%\)!important/,
  'The committee viewer light theme must use the same requested canvas gradient');
assert.match(html, /body:not\(\.theme-light\) #tab-home \.stage-card\[data-stage="grade9"\],[\s\S]*?linear-gradient\(145deg,#1E40AF/,
  'Grade 9 dark home card must use the sapphire brand palette');
assert.match(html, /body:not\(\.theme-light\) #tab-home \.stage-card\[data-stage="grade10"\],[\s\S]*?linear-gradient\(145deg,#065F46/,
  'Grade 10 dark home card must use the emerald brand palette');
assert.match(html, /body:not\(\.theme-light\) #tab-home \.stage-card\[data-stage="grade11"\],[\s\S]*?linear-gradient\(145deg,#78350F/,
  'Grade 11 dark home card must use the bronze brand palette');

assert.match(distributionManager, /try\s*\{[\s\S]*?result = await approveExamDistributionProposal\(\);[\s\S]*?finally\s*\{[\s\S]*?saving = false;[\s\S]*?renderManager\(\);/,
  'Distribution approval must always release its busy state when validation or cloud persistence throws');

assert.match(html, /id="cmd-dashboard-committee-select"/, 'The main Committee Dashboard must provide a selector for every saved committee');
assert.match(html, /openCommitteeModal\(uid, 'dashboard'\)/, 'Dashboard selector must open the dashboard-scoped committee editor');
assert.match(html, /openExamViewerCommittee\(button\.dataset\.timelineOpenCommittee\)/, 'Read-only timeline details must remain in the viewer module');

assert.match(html, /openCommitteeModal\(uid, 'dashboard'\)/, 'Only the Committee Dashboard entry point may enable manual override controls');
assert.match(html, /dashboard-committee-override-panel/, 'Manual override controls must be hidden outside the Committee Dashboard');
assert.match(html, /activeCommitteeModalSource !== 'dashboard'/, 'Manual override save and reset actions must reject non-dashboard entry points');
assert.match(html, /id="modal-comm-required-count"/, 'Committee dashboard must expose a per-committee seat-count override');
assert.match(html, /id="modal-comm-nationality-override"/, 'Committee dashboard must expose a per-committee nationality exception');
assert.match(html, /dashboardManualOverride: c\.dashboardManualOverride/, 'Manual committee overrides must be serialized independently on their assignment');
assert.match(html, /dashboardManualOverride: s\?\.dashboardManualOverride/, 'Manual committee overrides must survive cloud hydration');
assert.match(html, /requiredMonitorCount: assignment\?\.dashboardManualOverride/, 'The read-only committee viewer must show the effective manual seat count');

assert.match(html, /activeCommitteeModalSource === 'dashboard' &&[\s\S]*?committee\.dashboardManualOverride/, 'Only the manual dashboard candidate path may apply the committee-scoped nationality exception');
assert.match(html, /btn-save-committee-override/, 'Manual committee settings must be explicitly saved through the atomic duty-edit path');
assert.match(html, /btn-clear-committee-override/, 'Managers must be able to restore the original committee policy');
assert.match(html, /teacher\.nationalityNeedsReview === true/, 'Nationality exceptions must not admit teachers with unverified nationality');
assert.match(html, /teacher\.classificationNeedsReview === true/, 'Manual candidates must retain subject-classification eligibility checks');
assert.match(html, /const hasExplicitSubjectClassification = !!getTeacherDirectorySubjectClassification\(teacher\.subject\);[\s\S]*?teacher\.classificationNeedsReview === true && !hasExplicitSubjectClassification/, 'Manual replacement candidates must accept a recognized explicit subject classification even when a legacy review flag remains set');
assert.match(html, /persistDutyEditAtomically\(snapshot\)/, 'Manual committee changes must use atomic local/cloud persistence');
assert.match(html, /committee\.inv2 = null/, 'Reducing a committee to one seat must clear only its second seat');
assert.match(html, /dashboardOverride\.requiredMonitorCount === 1/, 'Candidate nationality policy must follow the effective per-committee seat count');
assert.match(html, /getEffectiveCommitteeRequiredMonitorCount\(committee\)/, 'Daily official reports must use the effective per-committee seat count');

assert.match(html, /committee\.dashboardManualOverride/, 'Committee validation must honor only a committee-scoped dashboard override');
assert.match(html, /assignment\?\.dashboardManualOverride\?\.requiredMonitorCount/, 'Dashboard status must use the committee-specific effective seat count');
assert.match(officialPrintCenter, /saved\.dashboardManualOverride/, 'Official signature printouts must reflect the saved committee seat count');
assert.match(officialPrintCenter, /ConstraintValidator\.isGradingReleaseDay\(source, date, releaseMap\)/,
  'Correction marks must follow the teacher specialty release pool, regardless of invigilation stage scope');
assert.doesNotMatch(officialPrintCenter, /teacherServesReleaseStage\(source, stage\)/,
  'Correction marks must not be filtered by the teacher invigilation-stage checkboxes');
assert.match(html, /dashboardManualOverride\?\.requiredMonitorCount/, 'Official report rows must reflect committee-specific seat counts');
assert.match(html, /function getRequiredMonitorCount\(committee\)[\s\S]*?state\.monitorCountByStageDate/, 'The allocator seat policy helper must remain stage/date based and must not read dashboard overrides');

console.log('Exam committees view separation tests passed.');
