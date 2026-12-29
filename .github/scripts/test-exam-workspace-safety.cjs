#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('exam-command.html', 'utf8');
const editor = fs.readFileSync('exam-command-interactive-editor.js', 'utf8');
const rules = fs.readFileSync('exam-command-rules.js', 'utf8');
const manager = fs.readFileSync('exam-command-distribution-manager.js', 'utf8');
const allocation = fs.readFileSync('exam-command-allocation.js', 'utf8');
const printCenter = fs.readFileSync('exam-command-print-center.js', 'utf8');
const settingsStart = manager.indexOf('async function openSettingsFromLanding()');
const settingsEnd = manager.indexOf('\n  function renderManager()', settingsStart);
assert.ok(settingsStart >= 0 && settingsEnd > settingsStart,
  'Distribution settings landing handler must be available.');
const settingsSource = manager.slice(settingsStart, settingsEnd);
assert.doesNotMatch(settingsSource, /workspace\.(?:begin|resume|switchTo)\(/,
  'Opening settings must not create, resume or switch a distribution workspace; reserve management is independent of distribution approval.');
assert.match(settingsSource, /Settings opens on the approved view[\s\S]*openManager\('settings'\)/,
  'Settings must open against the approved roster and leave every saved draft untouched until the administrator explicitly resumes it.');
assert.doesNotMatch(settingsSource, /const hasUnresumedOfficialEditDraft = workspace\.hasDraft/,
  'A saved new-distribution draft must not be confused with an unresumed official-edit draft.');
const payloadValidation = fs.readFileSync('supabase/functions/exam-control/payload-validation.ts', 'utf8');
assert.match(printCenter, /function whatsappDailyDatesFromSnapshot\(\)[\s\S]*?uniqueDates\(Array\.isArray\(state\.examSchedule\)/,
  'WhatsApp daily dates must derive from the current official exam schedule.');
const printDateContextSource = printCenter.slice(
  printCenter.indexOf('function getPrintCenterDateContext()'),
  printCenter.indexOf('function availableOfficialPrintDates()')
);
assert.match(printDateContextSource, /withPrintDataSnapshot\(function \(\)/);
assert.match(printDateContextSource, /whatsappDates:whatsappDailyDatesFromSnapshot\(\)/);
assert.match(printCenter, /function whatsappDailyDates\(\)[\s\S]*?getPrintCenterDateContext\(\)\.whatsappDates\.slice\(\)/,
  'The WhatsApp date list must reuse the date context built from the approved snapshot before reading the official schedule.');
assert.match(printCenter, /function whatsappDailyDates\(\)[\s\S]*?getPrintCenterDateContext\(\)\.whatsappDates\.slice\(\)/,
  'The displayed WhatsApp date list must be read from the approved official snapshot context.');
assert.match(printCenter, /var reportDates = context && Array\.isArray\(context\.whatsappDates\)[\s\S]*?: whatsappDailyDatesFromSnapshot\(\)/,
  'The WhatsApp model must include every school day in the official date span, even without saved committees, while reusing the approved context.');
const whatsappReleaseTokenStart = printCenter.indexOf('var tokens = new Set();', printCenter.indexOf('function whatsappDailyModelFromSnapshot'));
const whatsappReleaseTokenEnd = printCenter.indexOf('if (!tokens.size) return;', whatsappReleaseTokenStart);
assert.ok(whatsappReleaseTokenStart >= 0 && whatsappReleaseTokenEnd > whatsappReleaseTokenStart,
  'The WhatsApp correction-release token builder must be available.');
const whatsappReleaseTokenSource = printCenter.slice(whatsappReleaseTokenStart, whatsappReleaseTokenEnd);
assert.ok(
  whatsappReleaseTokenSource.includes("val(subjectKey) +") &&
  whatsappReleaseTokenSource.includes("(row.releaseScope ? '|' + val(row.releaseScope) : '')"),
  'WhatsApp correction entries must preserve the specialty scope used by the approved correction-release decision.'
);
assert.doesNotMatch(printCenter, /2026\/12\/20|2026\/12\/30/,
  'Future WhatsApp rosters must not use a fixed 2026 exam date span.');
assert.ok(manager.includes("const name = String(rawName || '').trim().replace(/\\s+/g, ' ');"),
  'Manual floor-monitor names must collapse repeated spaces, tabs and newlines before saving.');
assert.ok(manager.includes("teacherId:'manual-floor:' + normalizeArabicExamToken(name).replace(/\\s+/g, '-'),"),
  'Manual floor-monitor IDs must use the normalized name whitespace when creating stable IDs.');
assert.ok(allocation.includes("const match = /^([01]\\d|2[0-3]):([0-5]\\d)$/"),
  'Special committee interval fallback must parse normal HH:MM clock values when numeric minutes are absent.');
assert.doesNotMatch(manager, /replace\(\/\\\\s\+\/g/,
  'Manual floor-monitor normalization must not use a regex that matches literal backslashes instead of whitespace.');

assert.match(editor, /const proposalGrade9NationalityOverride = currentMode\(\)==='proposal' &&[\s\S]*?examCloudAccess\?\.canManage===true && examCloudAccess\?\.isGeneralAdmin===true[\s\S]*?ninthException && exceptions\.length===1[\s\S]*?exceptions\[0\]==='إسناد معلم وافد إلى لجنة الصف التاسع'[\s\S]*?if\(adminOverride\|\|proposalGrade9NationalityOverride\)/,
  'Only the General Admin may use the exact Grade 9 single-seat expatriate exception in a new proposal, with no other exception bundled into it.');
assert.match(editor, /if\(adminOverride\|\|proposalGrade9NationalityOverride\)[\s\S]*?return 'استثناء إداري:\s*'/,
  'The narrow proposal exception must still pass through the normal audited administrative-override path.');

// The editor's live mutations may only reach durable storage through explicit Save Draft.
assert.match(html, /examInteractiveDraftSaveAuthorized/,
  'Interactive edits need an explicit persistence authorization gate.');
const serializeStart = html.indexOf('StorageManager.serialize = () => {');
const serializeEnd = html.indexOf('\n    StorageManager.hydrate =', serializeStart);
assert.ok(serializeStart >= 0 && serializeEnd > serializeStart,
  'Workspace serializer must be available.');
const serializeSource = html.slice(serializeStart, serializeEnd);
assert.match(serializeSource, /hasUnsavedChanges[\s\S]*examInteractiveDraftSaveAuthorized/,
  'Generic serialization must not copy unsaved editor edits into the durable workspace payload.');

const saveDraftStart = html.search(/saveDraft:\s*async function\([^)]*\)\s*\{/);
const saveDraftEnd = html.indexOf('\n      },', saveDraftStart);
assert.ok(saveDraftStart >= 0 && saveDraftEnd > saveDraftStart,
  'Explicit draft save API must be available.');
const saveDraftSource = html.slice(saveDraftStart, saveDraftEnd);
assert.match(saveDraftSource, /examInteractiveDraftSaveAuthorized\s*=\s*true/,
  'Only explicit Save Draft may authorize persistence of unsaved editor changes.');
assert.match(saveDraftSource, /finally\s*\{\s*examInteractiveDraftSaveAuthorized\s*=\s*false/,
  'The explicit persistence authorization must always be released.');

// Pausing is a save-and-return operation, not a draft deletion.
const pauseStart = html.indexOf('async function pauseExamDistributionWorkspace(options = {})');
const pauseEnd = html.indexOf('function withOfficialExamRead(', pauseStart);
assert.ok(pauseStart >= 0 && pauseEnd > pauseStart,
  'Workspace pause function must be available.');
const pauseSource = html.slice(pauseStart, pauseEnd);
assert.match(pauseSource, /hasUnsavedChanges[\s\S]*return false/,
  'Pausing must refuse to hide unsaved interactive changes.');
assert.ok(pauseSource.indexOf('hasUnsavedChanges') < pauseSource.indexOf('StorageManager.save()'),
  'The unsaved-change guard must run before any pause persistence.');
assert.match(pauseSource, /await flushExamCloudSave\(\)/,
  'Pausing must wait for a confirmed cloud save before returning to the official view.');
assert.ok(pauseSource.indexOf('flushExamCloudSave()') < pauseSource.indexOf('StorageManager.hydrateCore(official'),
  'The official snapshot must not be restored before the draft save succeeds.');
assert.match(pauseSource, /examDistributionWorkspace\.activeMode\s*=\s*null/,
  'A successful pause must return to the official read-only view.');
assert.match(pauseSource, /options\.suppressSuccessToast !== true/,
  'A failed daily-signature approval must be able to persist its draft without a misleading generic success toast.');
assert.ok(html.includes('pauseExamDistributionWorkspace({suppressSuccessToast:true})'),
  'The failed daily-signature approval path must use the silent persistence pause.');

// Draft cancellation must not be exposed or reachable through an administrator control.
const workspaceExportStart = html.indexOf('window.ExamDistributionWorkspace = {');
const workspaceExportEnd = html.indexOf('// A default anchor', workspaceExportStart);
assert.ok(workspaceExportStart >= 0 && workspaceExportEnd > workspaceExportStart,
  'Workspace public API must be available.');
const workspaceExport = html.slice(workspaceExportStart, workspaceExportEnd);
assert.match(workspaceExport, /pause:\s*pauseExamDistributionWorkspace/,
  'The save-and-return operation must remain available.');
assert.doesNotMatch(workspaceExport, /discard|cancelDraft/i,
  'The public workspace API must not expose any draft discard/cancel operation.');
assert.doesNotMatch(html, /async function discardExamDistributionWorkspace|id=["']exam-workspace-discard["']/,
  'The draft discard implementation and UI control must be absent.');

// Stale edit workspaces are archived durably before a fresh edit is opened.
assert.match(serializeSource,
  /const recoveryWorkspaces = \(examDistributionWorkspace\.recoveryWorkspaces \|\| \[\]\)\.map[\s\S]*?workspace: examWorkspaceWithoutReserve\(record\.workspace\)/,
  'The workspace envelope must preserve each bounded recovery record while removing legacy embedded reserve rows.');
assert.match(serializeSource, /recoveryWorkspaces,\s*reserveTeacherAssignments:/,
  'The independent reserve ledger must remain a top-level envelope field beside the recovery archive.');
assert.match(html, /validExamRecoveryWorkspaceRecord/,
  'Archived recovery records must be validated during hydration.');
const archiveStart = html.indexOf('async function archiveStaleExamWorkspace(');
const archiveEnd = html.indexOf('function renderExamDistributionWorkspace()', archiveStart);
assert.ok(archiveStart >= 0 && archiveEnd > archiveStart,
  'The stale-workspace archive operation must be present.');
const archiveSource = html.slice(archiveStart, archiveEnd);
assert.match(archiveSource, /expected_revision:\s*examCloudRevision/,
  'Archiving a stale workspace must use optimistic cloud revision control.');
assert.match(archiveSource, /canonicalExamJson\(readBack\.payload\) === canonicalExamJson\(candidate\)/,
  'An uncertain archive save must be confirmed by reading back the exact saved envelope.');
assert.match(archiveSource, /setExamWorkspaceForMode\(mode, staleWorkspace\)/,
  'The active stale draft must be restored when its archive cannot be confirmed.');
const beginStart = html.indexOf('async function beginExamDistributionWorkspace(');
const beginEnd = html.indexOf('async function resumeExamDistributionWorkspace(', beginStart);
assert.match(html.slice(beginStart, beginEnd), /await archiveStaleExamWorkspace\(mode\)/,
  'Starting an edit from a stale draft must archive it before making a fresh copy.');
const resumeStart = html.indexOf('async function resumeExamDistributionWorkspace(');
const resumeEnd = html.indexOf('async function pauseExamDistributionWorkspace(', resumeStart);
assert.match(html.slice(resumeStart, resumeEnd), /await archiveStaleExamWorkspace\(targetMode\)/,
  'Direct resume must also recover from stale workspace metadata.');
const commitStart = html.indexOf('async function commitExamDistributionWorkspace()');
const commitEnd = html.indexOf('async function switchExamDistributionWorkspace(', commitStart);
assert.match(html.slice(commitStart, commitEnd), /nextRecoveryWorkspaces/,
  'Approval must archive other drafts whose official baseline was superseded.');
assert.match(workspaceExport, /archivedRecoveryCount/,
  'The administrator workspace API must expose the number of archived recovery drafts.');

// Moving a committee monitor must preserve and respect same-day floor-monitor duty.
const moveStart = editor.indexOf('function move(source,targetUid,targetSlot)');
const moveEnd = editor.indexOf('function undo()', moveStart);
assert.ok(moveStart >= 0 && moveEnd > moveStart,
  'Interactive committee move handler must be available.');
const moveSource = editor.slice(moveStart, moveEnd);
assert.doesNotMatch(moveSource, /clearFloorDutyForDate/,
  'Moving a committee monitor must never erase a same-day floor-monitor duty.');
assert.match(editor, /currentMode\(\)!=='edit'\)return 'التوزيع الجديد لا يسمح بأكثر من لجنة للمعلم في اليوم نفسه.'/,
  'Only manual editing of the approved distribution may allow a second same-day committee.');
assert.match(editor, /manualSameDayAssignmentOverrideTeacherIds/,
  'Manual same-day assignments must be explicitly marked on every involved committee record.');
assert.match(editor, /let furthestEnd=-Infinity,hasOverlap=false;[\s\S]*?if\(item\.start<furthestEnd\)hasOverlap=true;[\s\S]*?furthestEnd=Math\.max\(furthestEnd,item\.end\)/,
  'Manual same-day committee assignments must reject all overlapping time intervals, including nested intervals.');
assert.match(editor, /editorView==='matrix'\?renderTeacherDayMatrix/,
  'The editor must expose the teacher-by-day matrix view.');
assert.match(editor, /class="matrix-task '\+\(invalid\?'release-warning':'correction card-correction'\)/,
  'Correction duties must render with a stable correction task class distinct from release warnings.');
assert.match(editor, /matrix-task\.correction\{background:#dcfce7;border-color:#86efac;color:#166534\}/,
  'Correction duties must use the dedicated green matrix task styling.');
assert.ok(
  editor.includes(" class=\"matrix-task floor card-supervisor '+(floorSelected?'selected':'')+") &&
  editor.includes("cross-duty-rotation-selected"),
  'Floor-monitor duties must retain their supervisor task class and support mixed-duty rotation highlighting.'
);
assert.match(editor, /matrix-task\.floor\{background:#fce7f3;border-color:#f9a8d4;color:#9d174d\}/,
  'Floor-monitor duties must use the dedicated pink matrix task styling.');
assert.match(editor, /function getFloorDutyChecker\(\)[\s\S]*?assignments:state\?\.assignments/,
  'The cached floor-duty checker must invalidate when fallback assignment rows change.');
assert.match(editor, /renderFloorDutyChecker=getFloorDutyChecker\(\)/,
  'Editor redraws must reuse the reference-keyed floor-duty checker instead of rebuilding it.');
assert.doesNotMatch(editor, /renderFloorDutyChecker=ConstraintValidator\.createFloorMonitorConflictChecker/,
  'A routine editor redraw must not force a fresh floor-duty checker build.');

assert.match(moveSource, /candidateIssue\(person,target,rows,ignored,targetSlot\)/,
  'A floor-monitor duty must be validated as a same-day conflict before committee assignment.');
assert.doesNotMatch(
  editor.slice(editor.indexOf('function renderStorage('), editor.indexOf('function renderKpis(')),
  /floorReleasable|متاح بعد إلغاء مراقبة الدور/,
  'Floor monitors must not be offered as available committee candidates.'
);

// Correction-release triggers and beneficiary cohorts are deliberately separate.
assert.match(rules, /science:\s*\{\s*label:\s*'معلمو العلوم[\s\S]*?matchSubjects:\s*\['العلوم','الفيزياء','الكيمياء','العلوم البيئية','الأحياء'\]/,
  'The persisted Science cohort metadata remains compatible with legacy records.');
assert.match(rules, /'الفيزياء':\s*\['science'\][\s\S]*?'الكيمياء':\s*\['science'\][\s\S]*?'العلوم البيئية':\s*\['science'\][\s\S]*?'الأحياء':\s*\['science'\]/,
  'All four actual Science papers trigger specialty-scoped correction release.');
assert.match(rules, /social:\s*\{\s*label:\s*'معلمو الدراسات الاجتماعية'[\s\S]*?matchSubjects:\s*\['الدراسات الاجتماعية \(يشمل التاريخ والجغرافيا\)','الدراسات الاجتماعية','هذا وطني','التاريخ','الجغرافيا','الجغرافيا الاقتصادية','الحضارة الإسلامية'\]/,
  'A Social Studies release must include all linked History/Geography/This Is My Country/Civilization teachers.');
assert.match(rules, /const subjectToGroups = \{[\s\S]*?'الدراسات الاجتماعية': \['social'\][\s\S]*?'هذا وطني': \['social'\][\s\S]*?'التاريخ': \[\][\s\S]*?'الجغرافيا': \[\][\s\S]*?'الجغرافيا الاقتصادية': \[\][\s\S]*?'الحضارة الإسلامية': \[\]/,
  'Only Social Studies and This Is My Country open a Social release; linked subjects are beneficiaries only.');
assert.match(rules, /const SCIENCE_CORRECTION_MATCH_SUBJECTS_BY_DIRECTORY_GROUP = Object\.freeze\([\s\S]*?'science-physics': Object\.freeze\(\['الفيزياء'\]\)[\s\S]*?'science-chemistry': Object\.freeze\(\['الكيمياء'\]\)[\s\S]*?'science-biology': Object\.freeze\(\['الأحياء','العلوم البيئية'\]\)[\s\S]*?'science-environmental': Object\.freeze\(\[\]\)/,
  'Physics and Chemistry correct only their own papers; Biology corrects Biology and Environmental Science; Environmental teachers are not a correction pool.');
assert.match(rules, /'العلوم': \[\][\s\S]*?'العلوم \(شامل: فيزياء\/كيمياء\/أحياء\/بيئية\)': \[\]/,
  'Generic and non-existent comprehensive Science labels must not trigger a broad correction release.');
assert.match(rules, /const SCIENCE_MONITORING_BLOCKED_SUBJECTS_BY_GROUP = Object\.freeze\([\s\S]*?'science-physics': Object\.freeze\(\['العلوم','الفيزياء','العلوم البيئية'[\s\S]*?'science-chemistry': Object\.freeze\(\['العلوم','الكيمياء','العلوم البيئية'[\s\S]*?'science-biology': Object\.freeze\(\['العلوم','الأحياء','العلوم البيئية'/,
  'Physics, Chemistry and Biology monitoring exclusions must be maintained by one explicit matrix.');
assert.match(rules, /function getScienceCorrectionMatchSubjects\(teacherObj\)[\s\S]*?SCIENCE_CORRECTION_MATCH_SUBJECTS_BY_DIRECTORY_GROUP\[groupId\]\.slice\(\)/,
  'All report and release paths must use the same canonical Science correction pool resolver.');
assert.match(rules, /const specialtyScopedScience = !legacyBiologyOnly && group\.groupId === 'science'[\s\S]*?\['الفيزياء','الكيمياء','الأحياء','العلوم البيئية'\]\.includes\(subjectKey\)[\s\S]*?!isCombinedScienceEvent/,
  'All four actual Science papers use specialty-scoped release tokens.');
assert.match(html, /const hasOfficialAssignments = Array\.isArray\(official\.assignments\)[\s\S]*?item\?\.inv1\?\.id[\s\S]*?item\?\.inv2\?\.id/,
  'The edit workspace must recognize hydrated legacy nested committee seats as an existing official distribution.');
assert.match(rules, /const grade11GroupedScience = !legacyBiologyOnly && group\.groupId === 'science'[\s\S]*?event\.stageId === 'grade11'[\s\S]*?hasExplicitReleaseSubjectGroups/,
  'Explicit Grade 11 subject groups must remain specialty-scoped.');
assert.match(rules, /releaseScope: legacyBiologyOnly \? 'legacy-biology' :[\s\S]*?grade11GroupedScience \? 'grade11-specialty' :[\s\S]*?specialtyScopedScience \? 'science-specialty'/,
  'Both Grade 11 grouped and standalone Science specialty scopes must be retained by each release row.');
assert.match(rules, /scienceSpecialty: scope === 'science-specialty' \|\| scope === 'grade11-specialty'/,
  'A scoped release token must preserve specialty matching.');
assert.match(rules, /date, row\.groupId, row\.stageId, normalizeKey\(subjectKey\),\s*row\.releaseScope \|\| ''/,
  'The validated release-map rebuild must preserve Science specialty scope.');
assert.match(rules, /if \(\/دراس\|وطني\|تاريخ\|جغراف\|حضار\/\.test\(v\)\) return \{ groupId: 'social'/,
  'Teachers recorded under linked social subject names must resolve through the shared Social department classifier.');
assert.match(rules, /if \(groupId === 'social'\) return EXAM_GRADING_RELEASE_GROUP_META\.social\.matchSubjects;/,
  'All linked Social Studies teachers must receive the same correction-release cohort keys.');
assert.match(rules, /const releaseSubjectGroups = roomGroups\.map\(group =>/,
  'Grade 11 committee records must preserve each actual subject inside a grouped room.');
assert.match(rules, /const hasExplicitReleaseSubjectGroups = event\.records\.some/,
  'Grouped Grade 11 subjects must take precedence over the synthetic combined display label.');
assert.match(rules, /const matchingRecords = event\.records\.filter\(record => \{[\s\S]*?releaseSubjectGroups[\s\S]*?normalizeKey\(group\.subject/,
  'A Grade 11 correction row must use only the subject groups that match its actual subject.');
assert.match(rules, /const subjectEntries = matchingRecords\.flatMap\(record => \{[\s\S]*?releaseSubjectGroups[\s\S]*?group\.subjKeys/,
  'Beneficiary keys from a different subject group in the same room must not leak into this release row.');

assert.match(rules, /policy\.mode !== 'manual' \|\| \(workingDayOffset !== null && workingDayOffset >= 0\)/,
  'A manually selected correction release may use the first working day after the exam.');
assert.match(rules, /const candidates=dates\.filter\(date=>\{\s*const offset=getSchoolWorkingDayOffset\(examDate,date\);\s*return offset!==null&&offset>=0;/,
  'Correction-release recommendations must include the first working day after the exam.');
assert.match(rules, /minimumReleaseDate,\s*releaseDate: status === 'released'/,
  'Every release row, including a pending one, must expose its earliest eligible date.');
assert.match(manager, /const minimumReleaseDate = !policyLocked && row\.minimumReleaseDate/,
  'The correction date picker must enforce the earliest eligible date before any save attempt.');
assert.doesNotMatch(manager, /أقرب تاريخ مسموح:/,
  'The correction table must not invent or preselect the earliest legal date; the manager chooses only from the correction table.');
assert.ok(manager.includes('const releaseDateInput = hasPendingDate') && manager.includes(': storedDate;'),
  'The correction date input must retain only an explicitly saved or edited manager date.');
assert.equal((manager.match(/releaseOffset === null \|\| releaseOffset < 0/g) || []).length, 2,
  'Both individual and bulk correction saves must allow the first working day after the exam.');
const releaseValidationKeyBlock = (html.match(/const examReleaseValidationKeys = \[([\s\S]*?)\];/) || [])[1] || '';
assert.match(releaseValidationKeyBlock, /'examSchedule'[\s\S]*?'gradingReleaseDecisions'/,
  'Release validation must depend on the official schedule and manager decisions.');
assert.doesNotMatch(releaseValidationKeyBlock, /'assignments'|'monitorCountByStageDate'/,
  'Committee seat changes and monitor-count edits must not be blocked by an unchanged correction warning.');
// Standby planning is independent from committee allocation and is shown in both the proposal and unassigned pool.
assert.match(html, /StandbyAllocator:\s*Object\.freeze\(/,
  'The engine must expose the independent standby planner.');
assert.match(html, /standbyRequiredPerPeriod:\s*state\.standbyRequiredPerPeriod/,
  'The configured primary-reserve count must persist in the core snapshot.');
assert.match(html, /'standbyRequiredPerPeriod', 'grade12DedicatedTeacherIds'/,
  'The standby policy must be part of the official snapshot identity.');
assert.match(manager, /function renderStandbyAssignments\([\s\S]*?الاحتياط الأساسي[\s\S]*?الاحتياط الإضافي/,
  'Each exam date must display primary and additional standby by period.');
assert.match(manager, /function saveStandbyRequiredPerPeriod\([\s\S]*?freshDistributionWorkspaceActive/,
  'Only the general administrator may change the reserve policy before calculating a new proposal.');
assert.match(editor, /edm-ie-reserve-tag '\+\(reserveMeta\.type==='basic'\?'basic':'additional'\)/,
  'The unassigned teacher pool must apply the primary or additional standby class dynamically.');
assert.match(editor, /reserveMeta\.type==='basic'\?'احتياط أساسي':'احتياط إضافي'/,
  'The unassigned teacher pool must show the matching Arabic primary/additional standby label.');
assert.match(editor, /\.edm-ie-reserve-tag\.basic\{[\s\S]*?\.edm-ie-reserve-tag\.additional\{/,
  'Primary and additional standby badges must keep separate visual styles.');
assert.match(editor, /const teacherId=String\(teacher\.id\),targetDate=dateKey\(target\.date\)[\s\S]*?standbyBasicByTeacherDateCache\.get\(teacherId\+'\\|'\+targetDate\)/,
  'A primary standby teacher must remain tied to their selected period even after the temporary render context is cleared.');
assert.match(html, /additionalByDate\.get\(date\)[\s\S]*?additionalReserved\.has\(item\.id\)/,
  'An additional standby teacher must not be listed for multiple periods in one day.');
assert.match(html, /specialOverlap[\s\S]*?start<Number\(group\.endMin\)&&Number\(group\.startMin\)<end/,
  'A special-committee duty blocks standby only when its actual time overlaps the exam period.');
assert.match(html, /nationality===requiredNationality/,
  'Standby candidates must meet each committee’s configured nationality requirement.');
assert.match(printCenter, /oh-correction-day/,
  'Correction days must be printed with their dedicated green cell class.');
assert.match(printCenter, /oh-floor-day/,
  'Floor-monitor days must be printed with their dedicated pink cell class.');
assert.match(printCenter, /oh-empty-day/,
  'Days without any duty must retain the empty white cell class.');
assert.match(printCenter, /if \(!duty \|\| !duty\.entries\.length\) return;[\s\S]*?actualCount\+\+/,
  'Correction and floor-monitor-only days must not increment actual committee supervision days.');
assert.match(printCenter, /if \(!duty\.entries\.length\) \{[\s\S]*?if \(corrections\.length\) return '<td class="oh-correction-day/,
  'Correction-only days must be printed as correction, not as supervision.');
assert.match(printCenter, /if \(!duty\.entries\.length\) \{[\s\S]*?if \(duty\.floorMonitor\) return '<td class="oh-floor-day/,
  'Floor-monitor-only days must be printed separately from committee supervision.');
assert.match(printCenter, /var markerCount = \(corrections\.length \? 1 : 0\)[\s\S]*?if \(markerCount > 1\)[\s\S]*?oh-mixed-duty-day[\s\S]*?reserveMarkup/,
  'A date containing multiple correction, floor-monitor or reserve duties must display every distinct task type.');

// The fast teacher/day matrix accepts direct committee-card reassignment only in edit mode.
assert.match(editor, /data-editor-matrix-drop="true"/,
  'Teacher/day cells must expose the direct committee-card drop target.');
assert.match(editor, /function matrixCardDropIssue\([\s\S]*?candidateIssue\(teacher,sourceRow,rowsCache,new Set\(\),slot\)/,
  'Matrix drops must validate the target teacher using the existing eligibility policy.');
assert.match(editor, /dateKey\(sourceRow\.date\)!==dateKey\(targetDate\)/,
  'Matrix editing must not alter the official exam date.');
assert.match(editor, /matrix-drop-blocked/,
  'Unavailable targets must be shown in red during drag.');
assert.match(editor, /const storageScrollTop=storage\.scrollTop,storageScrollLeft=storage\.scrollLeft[\s\S]*?nextStorage\.scrollTop=storageScrollTop[\s\S]*?nextStorage\.scrollLeft=storageScrollLeft/,
  'Incremental matrix updates must preserve the storage panel scroll position while refreshing its contents.');
assert.match(editor, /const affectedIds=changedMatrixTeacherIds\(oldSnapshot\.rows,rows\);[\s\S]*?const stats=statsFor\(rows\);/,
  'Storage-only moves must still use the incremental patch path when no teacher row changed.');
assert.match(editor, /document\.addEventListener\('dragover',event=>[\s\S]*?dragOver\(event\)/,
  'The document-level delegated drag-over handler must route nested matrix and storage targets.');
assert.match(editor, /document\.addEventListener\('dragleave',event=>[\s\S]*?dragLeave\(event\)/,
  'The document-level delegated drag-leave handler must clear target feedback.');
assert.match(editor, /document\.addEventListener\('drop',event=>[\s\S]*?const staging=target\.closest\('\[data-editor-staging-drop\]'\)[\s\S]*?drop\(event\)/,
  'The document-level delegated drop handler must route matrix-to-staging moves through the shared validator.');
assert.match(editor, /function stageCommitteeSeat\([\s\S]*?row\[slot\]=null[\s\S]*?stagedSeatKeys\.add\(key\)/,
  'Staging must preserve a committee seat task while returning its teacher to the available pool.');
const stagedDropStart = editor.indexOf('function stagedSeatDropIssue(');
const stagedDropEnd = editor.indexOf('function assignStagedSeatToTeacher(', stagedDropStart);
const stagedDropSource = editor.slice(stagedDropStart, stagedDropEnd);
assert.ok(stagedDropStart >= 0 && stagedDropEnd > stagedDropStart &&
  stagedDropSource.includes('dragValidationCache.has(cacheKey)') &&
  stagedDropSource.includes('strictMovementEligibility(') && stagedDropSource.includes('movementSeatId(row.uid,parsed.slot)') &&
  stagedDropSource.includes('dragValidationCache.set(cacheKey,issue)'),
  'Staged-seat hover eligibility must use the real committee validator and cache repeated drag-over checks.');
assert.ok(editor.includes('function strictMovementDayIssue(') &&
  editor.includes('ConstraintValidator.isGradingReleaseDay(teacher,day,getReleaseMap())') &&
  editor.includes('state?.reserveTeacherAssignments') &&
  editor.includes('state?.floorMonitorAssignments'),
  'The strict destination-day validator must reject correction, reserve and floor-monitor obligations.');
assert.ok(editor.includes('function assignStagedSeatToTeacher(data,targetTeacherId,targetDate)') &&
  editor.includes('stagedSeatDropIssue(data,targetTeacherId,targetDate)'),
  'A staged task must be revalidated against the target teacher and date before assignment.');
assert.match(editor, /async function drop\(event\)[\s\S]*?dragValidationCache\.clear\(\);[\s\S]*?const correctionTarget/,
  'The final drop must clear hover-only cached eligibility and revalidate against current policy/data.');
assert.ok(editor.includes("setData('application/json',serialized)") &&
  editor.includes("setData('text/plain',serialized)"),
  'Drag payloads must be available through both JSON and plain-text transfer types for browser compatibility.');
assert.ok(editor.includes("getData('application/json')") &&
  editor.includes("getData('text/plain')"),
  'Drop handlers must fall back to the plain-text payload when custom MIME data is unavailable.');
assert.ok(editor.includes('matrix-task[draggable=true]{cursor:grab;user-select:none;-webkit-user-drag:element}') &&
  editor.includes('edm-ie-staged-card[draggable=true]{cursor:grab;user-select:none;-webkit-user-drag:element}'),
  'Draggable committee cards must suppress accidental text selection and expose grab/grabbing affordances.');
assert.ok(editor.includes('data-editor-matrix-select="true"') &&
  editor.includes("if(matrixCell&&selected)") &&
  editor.includes("if(matrixCard)"),
  'The teacher matrix must support selecting a committee card and tapping a same-day target cell when native drag is unavailable.');
assert.ok(editor.includes("function activateMatrixCard(matrixCard)") &&
  editor.includes("if(String(teacher.id)===String(selected.teacherId))") &&
  editor.includes("function activateMatrixTargetCell(matrixCell)"),
  'A manager must be able to switch the selected source to another committee card assigned to the same teacher.');
assert.ok(editor.includes("event.key==='Escape'") &&
  editor.includes("if(activationKey&&matrixCard)") &&
  editor.includes("matrixCard.click()") &&
  editor.includes("if(activationKey&&matrixCell)") &&
  editor.includes("const matrixKeyboardTarget=editableMatrix") &&
  editor.includes('class="matrix-keyboard-target"') &&
  editor.includes('data-editor-matrix-drop="true"') &&
  editor.includes("matrixCell=event.target.closest?.('[data-editor-matrix-drop=\"true\"]')"),
  'Matrix cards and native keyboard target buttons inside same-day destination cells must support Enter/Space, with Escape cancellation.');
assert.ok(editor.includes("const cardTag=editable?'button':'div'") &&
  editor.includes('type="button"') &&
  editor.includes("event.preventDefault();") &&
  editor.includes("event.stopPropagation();") &&
  editor.includes("matrixCard.click();"),
  'Editable committee buttons must route keyboard activation through one delegated click and prevent duplicate native activation.');
assert.ok(editor.includes("aria-pressed=\"'+(isSelected?'true':'false')+'\"") &&
  editor.includes(".matrix-task.committee.selected{"),
  'A selected touch-move card must expose its selection state visually and accessibly.');

assert.match(editor, /data-editor-unstage/,
  'A staged committee-seat card must be returnable to its original vacant seat.');
assert.match(editor, /stagedSeats:\[\.\.\.stagedSeatKeys\]/,
  'Undo snapshots must include the staged committee-seat list.');
assert.match(editor, /function restoreMutationState\(snapshot\)[\s\S]*?state\.lockedCommittees=JSON\.parse\(JSON\.stringify\(snapshot\.locks\|\|\{\}\)\)[\s\S]*?stagedSeatKeys=new Set\(snapshot\.stagedSeats\|\|\[\]\)/,
  'Rejected manual moves must restore every saved lock and temporary editor state from their pre-move snapshot.');
const rollbackSections = [
  ['function stageCommitteeSeat(', 'function unstageCommitteeSeat('],
  ['function assignStagedSeatToTeacher(', 'function changedMatrixTeacherIds('],
  ['function move(source,targetUid,targetSlot)', 'function matrixCardDropIssue('],
  ['function moveMatrixCardToTeacher(', 'function sendToStorage('],
  ['function sendToStorage(', 'function returnToUnassigned('],
  ['function undo()', 'function chooseSeat(']
];
for (const [start,end] of rollbackSections) {
  const from=editor.indexOf(start),to=editor.indexOf(end,from);
  assert.ok(from>=0&&to>from,'Manual edit operation must remain available: '+start);
  const source=editor.slice(from,to);
  assert.ok(source.includes('restoreMutationState('),
    'Manual edit operation must restore locks and temporary state on rejection/failure: '+start);
}
assert.match(editor, /function sendToStorage\([\s\S]*?refreshManualSameDayOverrides\(rows,\[removed\.id\](?:,true)?\)[\s\S]*?restoreMutationState\(before\)/,
  'Sending one seat to storage must recalculate only the removed teacher\'s same-day manual-exception markers and roll them back atomically if validation fails.');

assert.match(editor, /stagedSeatKeys:\[\.\.\.stagedSeatKeys\]/,
  'The workspace editor state must persist staged seat IDs independently from the teacher hold pool.');
assert.match(editor, /hasStagedSeats:\(\)=>stagedSeatKeys\.size>0/,
  'The editor must expose staged tasks so official approval can reject incomplete distributions.');
assert.match(html, /hasStagedSeats\?\.\(\) === true[\s\S]*?لا يمكن اعتماد التوزيع وفي صندوق تخزين بطاقات اللجان/,
  'Official distribution approval must be blocked while any staged committee seat remains unassigned.');
assert.match(html, /\['temporaryHoldIds','stagedSeatKeys'\]/,
  'The workspace envelope must whitelist only the known editor-state fields.');
assert.match(payloadValidation, /allowedFields = new Set\(\["temporaryHoldIds", "stagedSeatKeys"\]\)[\s\S]*?stagedSeatKeys\.length > 1000/,
  'The cloud payload validator must bound and validate staged committee-seat keys.');
assert.match(editor, /matrix-drop-ready/,
  'Available targets must have visible valid-drop feedback.');
assert.match(editor, /function correctionMoveIssue\([\s\S]*?floorDuty\(teacher,\{date\}\)[\s\S]*?specialDuty\(teacher,\{date\}\)/,
  'Correction-day moves must turn red and be blocked when a teacher has committee/floor/special duty conflicts.');
assert.match(editor, /correction-drop-blocked/,
  'Unavailable correction destinations must be highlighted red.');
assert.match(editor, /dragValidationCache/,
  'Drag eligibility must be cached during pointer movement to avoid repeated full checks.');
assert.match(manager, /function saveCorrectionReleaseDraft\(reason\)[\s\S]*?hasEditableExamWorkspace\(\)[\s\S]*?StorageManager\.save\(\) === true/,
  'Correction-release decisions must persist only through the active isolated edit/new workspace.');
assert.match(manager, /const saved=await saveGradingReleaseDecision\(row\.key,'release',date,\{preserveEditWorkspace:true\}\)[\s\S]*?persistedEnvelope\?\.officialEditWorkspace/,
  'Moving a correction date must confirm that the saved decision remains inside the isolated edit workspace.');
assert.match(manager, /const saved=await saveGradingReleaseDecision\(row\.key,'release',date,\{preserveEditWorkspace:true\}\)[\s\S]*?officialSnapshotUnchanged/,
  'A correction-date move must verify that the official snapshot remains unchanged.');
assert.match(manager, /const affected=roster\.filter\([\s\S]*?isGradingReleaseDay[\s\S]*?floorChecker\(teacher,\{date\}\)/,
  'A moved correction day must validate every linked teacher against committees, special duties and active floor-monitor duties.');
assert.match(manager, /saveGradingReleaseDecision\(row\.key,'release',date,\{preserveEditWorkspace:true\}\)/,
  'Correction moves must use the safe edit-workspace save path.');
assert.doesNotMatch(editor, /sameDayRows\.length>=2|group\.rows\.length>2/,
  'Approved editing must allow any number of non-overlapping committees in one day.');
assert.match(editor, /currentMode\(\)!=='edit'\)return 'التوزيع الجديد لا يسمح بأكثر من لجنة للمعلم في اليوم نفسه\.'/,
  'The new-distribution rules must continue to reject multiple committees per teacher/day.');

// Execute the actual standby planner with deterministic exam/teacher fixtures.
function findMatchingBrace(source, startIndex) {
  let depth = 0, quote = null, escaped = false, lineComment = false, blockComment = false;
  for (let i = startIndex; i < source.length; i++) {
    const ch = source[i], next = source[i + 1];
    if (lineComment) { if (ch === '\n') lineComment = false; continue; }
    if (blockComment) {
      if (ch === '*' && next === '/') { blockComment = false; i++; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && next === '/') { lineComment = true; i++; continue; }
    if (ch === '/' && next === '*') { blockComment = true; i++; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return i;
  }
  throw new Error('Unable to extract the StandbyAllocator object literal.');
}
const standbyAnchor = 'StandbyAllocator: Object.freeze(';
const standbyAnchorIndex = html.indexOf(standbyAnchor);
assert.ok(standbyAnchorIndex >= 0, 'StandbyAllocator must exist in the Exam Distribution Engine.');
const standbyObjectStart = html.indexOf('{', standbyAnchorIndex + standbyAnchor.length);
const standbyObjectEnd = findMatchingBrace(html, standbyObjectStart);
const standbyObjectSource = html.slice(standbyObjectStart, standbyObjectEnd + 1);
const specialRecords = [];
const standbySandbox = {
  state: { assignments:[], examSchedule:[], floorMonitorAssignments:[], specialCommittee:{assignments:[]} },
  getExamPeriodId(committee) {
    return String(committee?.periodId || committee?.periodNumber || committee?.period || '1');
  },
  getExamPeriodGroups(committees) {
    const groups = new Map();
    committees.forEach(committee => {
      const date = String(committee.date || '');
      const periodId = String(committee.periodId || '');
      const key = date + '|' + periodId;
      if (!groups.has(key)) groups.set(key, {
        key, date, periodId, label:periodId === '1' ? 'الفترة الأولى' : 'الفترة الثانية',
        startMin:Number(committee.startMin), endMin:Number(committee.endMin), committees:[]
      });
      groups.get(key).committees.push(committee);
    });
    return [...groups.values()].sort((a,b) =>
      a.date.localeCompare(b.date) || a.startMin-b.startMin
    );
  },
  getExamPeriodLabel(group) { return group.label; },
  getRequiredMonitorNationality(committee) { return String(committee.requiredNationality || ''); },
  teacherCanMonitorExamStage(teacher, stageId) {
    return !Array.isArray(teacher.ineligibleStages) || !teacher.ineligibleStages.includes(stageId);
  },
  isCoreTeacherUnavailableOnDate(teacher, date) {
    return (teacher.grade12Dates || []).includes(date);
  },
  window:{ ExamSpecialCommittee:{ getPrintRecords:() => specialRecords } },
  ConstraintValidator:{
    createFloorMonitorConflictChecker() {
      return (teacher, duty) => (teacher.floorDates || []).includes(String(duty.date || ''));
    },
    isExcused(teacher,date) { return (teacher.excusedDates || []).includes(date); },
    isGradingReleaseDay(teacher,date,map) {
      return !!map?.[date]?.has(String(teacher.id));
    },
    isSubjectConflict(teacher,committee) {
      return (teacher.blockedSubjects || []).includes(String(committee.subject || ''));
    }
  }
};
vm.createContext(standbySandbox);
vm.runInContext('this.StandbyAllocator = Object.freeze(' + standbyObjectSource + ');', standbySandbox);
const standbyDate = '2026/12/20';
const makeCommittee = (uid,periodId,subject,startMin,endMin) => ({
  uid,date:standbyDate,periodId,subject,stageId:'grade9',grade:'تاسع',
  startMin,endMin,requiredNationality:'عماني',
  inv1:{id:'reserve-assigned'},inv2:null
});
const standbyCommittees = [
  makeCommittee('p1-history','1','التاريخ',480,600),
  makeCommittee('p1-math','1','الرياضيات',480,600),
  makeCommittee('p2-english','2','اللغة الإنجليزية',630,750)
];
standbySandbox.state.examSchedule = standbyCommittees;
const standbyTeachers = [
  {id:'reserve-assigned',name:'مكلف بالفعل',nat:'عماني',subject:'رياضيات'},
  {id:'reserve-high',name:'أعلى نصاب',nat:'عماني',subject:'رياضيات'},
  {id:'reserve-mid',name:'نصاب متوسط',nat:'عماني',subject:'رياضيات'},
  {id:'reserve-low',name:'نصاب أقل',nat:'عماني',subject:'رياضيات'},
  {id:'reserve-subject',name:'متعارض جزئياً',nat:'عماني',subject:'تاريخ',blockedSubjects:['الرياضيات']},
  {id:'reserve-expat',name:'جنسية غير مطلوبة',nat:'وافد',subject:'رياضيات'},
  {id:'reserve-absent',name:'غائب',nat:'عماني',subject:'رياضيات',excusedDates:[standbyDate]},
  {id:'reserve-floor',name:'مراقب دور',nat:'عماني',subject:'رياضيات',floorDates:[standbyDate]},
  {id:'reserve-grade12',name:'مكلف بالثاني عشر',nat:'عماني',subject:'رياضيات',grade12Dates:[standbyDate]},
  {id:'reserve-released',name:'مفرغ للتصحيح',nat:'عماني',subject:'رياضيات'}
];
const standbyStats = [
  {id:'reserve-assigned',hours:30,daysSet:['2026/12/16','2026/12/17']},
  {id:'reserve-high',hours:12,daysSet:['2026/12/17']},
  {id:'reserve-mid',hours:8,daysSet:['2026/12/16']},
  {id:'reserve-low',hours:4,daysSet:[]},
  {id:'reserve-subject',hours:6,daysSet:[]},
  {id:'reserve-expat',hours:15,daysSet:[]},
  {id:'reserve-absent',hours:20,daysSet:[]},
  {id:'reserve-floor',hours:18,daysSet:[]},
  {id:'reserve-grade12',hours:17,daysSet:[]},
  {id:'reserve-released',hours:16,daysSet:[]}
];
const releaseMapForStandby = {
  [standbyDate]:new Set(['reserve-released'])
};
const standbyPlan = standbySandbox.StandbyAllocator.plan(
  standbyCommittees,standbyTeachers,releaseMapForStandby,standbyStats,1
);
assert.equal(standbyPlan.periods.length,2,'Each real exam period must receive its own standby result.');
assert.equal(standbyPlan.periods[0].basic[0]?.id,'reserve-high',
  'The highest actual monitoring-hours teacher must be selected as the first basic reserve.');
assert.equal(standbyPlan.periods[1].basic[0]?.id,'reserve-mid',
  'A primary reserve must not be assigned to two periods on the same date.');
assert.ok(!standbyPlan.periods.some(period=>period.basic.concat(period.additional).some(item=>item.id==='reserve-assigned')),
  'A teacher already monitoring a committee that date must not be selected as standby, even with the highest workload.');
const additionalIdsByPeriod = standbyPlan.periods.map(period => new Set(period.additional.map(item=>item.id)));
for (const id of additionalIdsByPeriod[0]) {
  assert.ok(!additionalIdsByPeriod[1].has(id),
    'The same additional reserve teacher must not be advertised for two periods on one day: ' + id);
  assert.ok(!standbyPlan.periods.some(period=>period.basic.some(item=>item.id===id)),
    'A primary reserve for any period must not also appear as additional standby.');
}
const allowedSubject = standbyPlan.periods.flatMap(period=>period.basic.concat(period.additional))
  .find(item=>item.id==='reserve-subject');
assert.ok(allowedSubject && allowedSubject.eligibleCommitteeUids.includes('p1-history') &&
  !allowedSubject.eligibleCommitteeUids.includes('p1-math'),
  'A subject-conflicted reserve may only be listed for committees whose subjects they may monitor.');
for (const blockedId of ['reserve-expat','reserve-absent','reserve-floor','reserve-grade12','reserve-released']) {
  assert.ok(!standbyPlan.periods.some(period=>period.basic.concat(period.additional).some(item=>item.id===blockedId)),
    'Unavailable/incorrectly qualified teachers must not enter a standby list: ' + blockedId);
}
const specialTeacher={id:'special-overlap',name:'تكليف خاص',nat:'عماني',subject:'رياضيات'};
const ordinaryTeacher={id:'ordinary',name:'متاح',nat:'عماني',subject:'رياضيات'};
specialRecords.push({
  date:standbyDate,startMin:630,endMin:750,segments:[{startMin:630,endMin:750}],
  inv1:{id:'special-overlap'}
});
const p1Only=standbySandbox.StandbyAllocator.plan(
  [standbyCommittees[0]],[specialTeacher,ordinaryTeacher],{},[],0
);
const p2Only=standbySandbox.StandbyAllocator.plan(
  [standbyCommittees[2]],[specialTeacher,ordinaryTeacher],{},[],0
);
assert.ok(p1Only.periods[0].additional.some(item=>item.id==='special-overlap'),
  'A non-overlapping special-committee session must not block standby in an earlier period.');
assert.ok(!p2Only.periods[0].additional.some(item=>item.id==='special-overlap'),
  'An overlapping special-committee session must block standby in that period.');
const shortPlan=standbySandbox.StandbyAllocator.plan(
  [standbyCommittees[0]],[ordinaryTeacher],{},[],2
);
assert.equal(shortPlan.shortages[0]?.shortage,1,
  'A shortage of primary reserve must be reported rather than filled with an ineligible teacher.');

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function pauseContext({ unsaved = false, saveOk = true, cloudOk = true } = {}) {
  const calls = { save:0, flush:0, hydrate:0, local:0, toast:[], refresh:0, render:0 };
  const context = {
    window: {
      ExamInteractiveAssignmentEditor: { hasUnsavedChanges:unsaved },
      refreshExamDistributionManager:() => { calls.refresh += 1; }
    },
    examDistributionWorkspace: {
      activeMode:'edit',
      officialSnapshot:{ marker:'official-snapshot' },
      officialReadDepth:0
    },
    examCloudSaveTimer:null,
    examCloudRevision:17,
    lastDurableExamSnapshot:null,
    state:{ pendingDistributionProposal:{ id:'draft-proposal' } },
    StorageManager:{
      save() { calls.save += 1; return saveOk; },
      hydrateCore(payload) { calls.hydrate += 1; context.liveCore=clone(payload); return true; },
      serialize() { return { schemaVersion:8, marker:'saved-envelope' }; }
    },
    cloneExamSnapshot:clone,
    getOfficialExamIndependentLedgers:() => ({
      reserveTeacherAssignments:[],
      floorMonitorAssignments:[],
      floorMonitorSubjectLabels:{}
    }),
    setLiveExamIndependentLedgers:ledgers => { context.liveLedgers = clone(ledgers); },
    flushExamCloudSave:async () => {
      calls.flush += 1;
      return cloudOk ? { ok:true, revision:18 } : { ok:false, error:'mock cloud failure' };
    },
    captureExamOfficialStateIdentity:() => {},
    recomputeDerivedState:() => {},
    writeExamLocalCache:() => { calls.local += 1; return true; },
    renderExamDistributionWorkspace:() => { calls.render += 1; },
    renderAll:() => { calls.render += 1; },
    showToast:(message,tone) => calls.toast.push({message,tone})
  };
  vm.createContext(context);
  vm.runInContext(
    pauseSource + '\nthis.pauseExamDistributionWorkspace = pauseExamDistributionWorkspace;',
    context,
    { filename:'exam-command.html:pauseExamDistributionWorkspace' }
  );
  return { context, calls };
}

(async () => {
  {
    const { context, calls } = pauseContext({ unsaved:true });
    const result = await context.pauseExamDistributionWorkspace();
    assert.equal(result,false,'Pause must be refused while the interactive editor has unsaved changes.');
    assert.equal(calls.save,0,'An unsaved editor state must not be copied by generic pause serialization.');
    assert.equal(calls.flush,0,'No cloud save may start while the editor remains dirty.');
    assert.equal(context.examDistributionWorkspace.activeMode,'edit');
    assert.ok(calls.toast.some(item => item.tone === 'warning'));
  }
  {
    const { context, calls } = pauseContext({ saveOk:false });
    const result = await context.pauseExamDistributionWorkspace();
    assert.equal(result,false,'A failed local save must not return to the official view.');
    assert.equal(calls.flush,0,'A cloud save must not start when the local save failed.');
    assert.equal(context.examDistributionWorkspace.activeMode,'edit');
    assert.equal(calls.hydrate,0);
  }
  {
    const { context, calls } = pauseContext({ cloudOk:false });
    const result = await context.pauseExamDistributionWorkspace();
    assert.equal(result,false,'A failed cloud save must not report a successful pause.');
    assert.equal(calls.save,1);
    assert.equal(calls.flush,1);
    assert.equal(calls.hydrate,0,'The official snapshot must remain untouched when cloud persistence fails.');
    assert.equal(context.examDistributionWorkspace.activeMode,'edit');
    assert.equal(calls.local,0);
    assert.ok(calls.toast.some(item => item.tone === 'error'));
  }
  {
    const { context, calls } = pauseContext();
    const result = await context.pauseExamDistributionWorkspace();
    assert.equal(result,true,'A successfully persisted draft should return to the official view.');
    assert.equal(calls.save,1);
    assert.equal(calls.flush,1);
    assert.equal(calls.hydrate,1);
    assert.equal(context.liveCore.marker,'official-snapshot');
    assert.equal(context.examDistributionWorkspace.activeMode,null);
    assert.equal(context.state.pendingDistributionProposal,null);
    assert.equal(calls.local,1,'The resulting envelope should be written to local recovery storage.');
    assert.equal(context.lastDurableExamSnapshot.marker,'saved-envelope');
    assert.ok(calls.toast.some(item => item.tone === 'success'));
  }

  console.log('Exam workspace explicit-save, safe pause, floor-duty protection and no-discard tests passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });

// A seat replacement must not be rejected by unrelated violations that already
// existed when the administrator opened the edit workspace. New violations,
// including an increased duplicate count, remain blocking.
const baselineStart = editor.indexOf('  function countViolations(violations) {');
const baselineEnd = editor.indexOf('  function summary(', baselineStart);
assert.ok(baselineStart >= 0 && baselineEnd > baselineStart,
  'Edit-workspace baseline violation helpers must be available.');
const baselineHelpers = editor.slice(baselineStart, baselineEnd);
const baselineSandbox = {};
vm.runInNewContext(baselineHelpers + '\nthis.countViolations=countViolations; this.introducedViolations=introducedViolations;', baselineSandbox);
const hilal24 = 'ممنوع تكليف هلال جميل المخمري بالمراقبة في يوم تصحيح مادته: 2026/12/24';
const hilal28 = 'ممنوع تكليف هلال جميل المخمري بالمراقبة في يوم تصحيح مادته: 2026/12/28';
const baselineCounts = baselineSandbox.countViolations([hilal24, hilal28]);
assert.deepEqual(
  Array.from(baselineSandbox.introducedViolations([hilal24, hilal28], baselineCounts)),
  [],
  'Existing correction-day violations for another teacher must not block an unrelated replacement.'
);
assert.deepEqual(
  Array.from(baselineSandbox.introducedViolations([hilal24, hilal28, 'مخالفة جديدة'], baselineCounts)),
  ['مخالفة جديدة'],
  'A replacement that introduces a new violation must still be rejected.'
);
const duplicateBaseline = baselineSandbox.countViolations([hilal24]);
assert.deepEqual(
  Array.from(baselineSandbox.introducedViolations([hilal24, hilal24], duplicateBaseline)),
  [hilal24],
  'An increased count of an existing violation must be treated as a newly introduced defect.'
);
assert.match(editor, /editBaselineViolationCounts=countViolations\(lastValidatedResult\?\.violations\|\|\[\]\)/,
  'The baseline must be captured from a fresh full validation when the edit workspace opens.');
assert.match(editor, /const introduced=editBaselineViolationCounts instanceof Map[\s\S]*?introducedViolations\(fullValidation\.violations,editBaselineViolationCounts\)/,
  'Draft save must reject only newly introduced hard violations relative to the edit baseline.');
assert.match(editor, /if\(ConstraintValidator\.isGradingReleaseDay\(teacher,day,getReleaseMap\(\)\)\)[\s\S]*?لا يجوز تكليفه بالمراقبة/,
  'The targeted candidate check must continue to reject a genuinely unavailable correction-day teacher.');
