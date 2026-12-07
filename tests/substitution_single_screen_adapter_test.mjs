import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const adapter=html.match(/<script id="substitution-single-screen-adapter">([\s\S]*?)<\/script>/)?.[1]||'';
const style=html.match(/<style id="substitution-single-screen-theme-v3">([\s\S]*?)<\/style>/)?.[1]||'';
test('single-screen adapter is installed and creates the four independent portal destinations',()=>{
 assert.ok(adapter.length>5000);for(const name of ['date','edit','archive','stats','absentees','smart'])assert.ok(adapter.includes("'"+name+"'"));
 assert.match(adapter,/subx-hub-rect/);assert.match(style,/\.subx-screen\.is-visible/);assert.match(style,/\.subx-hub-rect/);assert.match(html,/#substitutionView>\.hidden\{display:none!important\}/);
});
test('date and distribution transitions wait for their asynchronous data operations',()=>{
 assert.match(adapter,/await window\.substitutionLoadAbsentees\?\.\(\);go\('absentees'\)/);
 assert.match(adapter,/await window\.substitutionGeneratePlan\?\.\(\);if\(plan/);
});
test('the restored illustrated absence-reason picker is the single modal used by all reserve flows',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.match(workflow,/function openAbsenceReasonPicker\(absentName,onConfirm,initialValue\)/);
 assert.match(workflow,/window\.openSubstitutionAbsenceReasonPicker = function\(absentName,currentValue,onConfirm\)/);
 assert.match(workflow,/timetableDailyAbsenceReasonModal/);
 assert.doesNotMatch(workflow,/Object\.defineProperty\(window, "openSubstitutionAbsenceReasonPicker"/);
 assert.doesNotMatch(html,/subxReasonPopup/);
 assert.doesNotMatch(html,/window\.openSubstitutionAbsenceReasonPicker=function/);
});
test('archive is loaded from the department-scoped backend archive action and has A4 print styling',()=>{
 assert.match(adapter,/action:'timetable_substitution_archive'/);
 assert.match(adapter,/subxArchivePrint/);assert.match(style,/\.subx-a4-sheet/);
});
test('statistics use the selected multi-department state rather than a removed checkbox',()=>{
 assert.match(html,/includeOtherDepartments:\(typeof substitutionOtherDepartmentsEnabled==='function'\?substitutionOtherDepartmentsEnabled\(\):false\)/);
});

test('archive actions are shown only when the server authorizes edit or delete',()=>{
 assert.match(adapter,/x\.canEdit\?/);assert.match(adapter,/x\.canDelete\?/);
 assert.match(adapter,/action:'timetable_substitution_update'/);assert.match(adapter,/action:'timetable_substitution_cancel'/);
 assert.match(adapter,/weekday:subxWeekdayFor\(b\.dataset\.date\)/);
});
test('archive edit and delete refresh the database-backed archive after success',()=>{
 assert.match(adapter,/await loadArchive\(hostId\)/);assert.match(adapter,/تم تعديل التكليف/);
});

test('edit portal opens the same department-scoped archive with permitted actions',()=>{
 assert.ok(adapter.includes('id="subxEditMountArea"'));
 assert.ok(adapter.includes("if(n==='edit')loadArchive('subxEditMountArea')"));
 assert.ok(adapter.includes("if(n==='archive')loadArchive('subxArchiveMountArea')"));
});
test('archive cancellation UI never offers delete for completed rows',()=>{
 const backend=fs.readFileSync(new URL('../supabase/functions/timetable-management/index.ts',import.meta.url),'utf8');
 assert.match(backend,/canDelete:Boolean[\s\S]{0,500}\["assigned","confirmed"\]\.includes\(String\(row\.status\|\|""\)\)/);
});

test('navigation toggles the hub as well as each sub-screen so only one screen is visible',()=>{assert.match(adapter,/hub\.classList\.toggle\('is-visible',n==='hub'\)/);assert.match(adapter,/Object\.entries\(screens\)\.forEach/);});

test('archive mutations compute the backend weekday independently of the private distribution scope',()=>{assert.match(adapter,/function subxWeekdayFor\(date\)/);assert.match(adapter,/weekday:subxWeekdayFor\(b\.dataset\.date\)/);});

test('archive edit and delete refresh the active mount rather than a hidden archive panel',()=>{assert.equal((adapter.match(/await loadArchive\(hostId\)/g)||[]).length,2);});
test('absentee selection card is made visible after moving it into its dedicated screen',()=>{
 assert.match(adapter,/if\(absentee\)\{screens\.absentees\.append\(absentee\);absentee\.classList\.remove\('hidden'\);\}/);
});

test('absence picker offers exactly the five requested reasons and preserves legacy/custom values',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.ok(workflow.includes('const ABSENCE_REASON_OPTIONS=["مراجعة مستشفى","دورة تدريبية","طارئة","إجازة مرضية","أخرى"]'));
 assert.match(workflow,/maxlength="500"/);
 assert.match(workflow,/const value=choice==="أخرى"\?\(custom\?"أخرى: "\+custom:"أخرى"\):choice/);
 const start=workflow.indexOf('const ABSENCE_REASON_OPTIONS=');
 const end=workflow.indexOf('// One illustrated reason picker',start);
 assert.ok(start>=0&&end>start);
 const helpers=new Function(workflow.slice(start,end)+'; return {normalizeAbsenceReasonPickerValue,formatReserveAbsenceReason};')();
 assert.deepEqual(helpers.normalizeAbsenceReasonPickerValue('موعد مستشفى'),{selected:'مراجعة مستشفى',customValue:''});
 assert.deepEqual(helpers.normalizeAbsenceReasonPickerValue('مرضية'),{selected:'إجازة مرضية',customValue:''});
 assert.deepEqual(helpers.normalizeAbsenceReasonPickerValue('أخرى: ظرف عائلي'),{selected:'أخرى',customValue:'ظرف عائلي'});
 assert.deepEqual(helpers.normalizeAbsenceReasonPickerValue('مهمة رسمية'),{selected:'أخرى',customValue:'مهمة رسمية'});
 assert.deepEqual(helpers.normalizeAbsenceReasonPickerValue(''),{selected:'',customValue:''});
 assert.equal(helpers.formatReserveAbsenceReason('موعد مستشفى'),'مراجعة مستشفى');
 assert.equal(helpers.formatReserveAbsenceReason('مرضية'),'إجازة مرضية');
});
test('the restored absence modal retains its selected-state and accessible choice styling',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.match(workflow,/#timetableDailyAbsenceReasonModal \.tt-absence-reason-option:has\(input:checked\)/);
 assert.match(workflow,/ttAbsenceReasonChoice/);
 assert.match(workflow,/fa-hospital/);
 assert.match(workflow,/fa-kit-medical/);
 assert.doesNotMatch(html,/#substitutionView #subxReasonPopup/);
});
test('absence screen has a validated next step and smart distribution owns the generate action',()=>{
 assert.match(adapter,/id='subxAbsenteesNext'/);
 assert.match(adapter,/حدد معلماً غائباً واحداً على الأقل/);
 assert.match(adapter,/حدد سبب الغياب لكل معلم قبل الانتقال/);
 assert.match(adapter,/screens\.smart\.insertBefore\(generateButton,plan\|\|null\)/);
});

test('canonical single-screen adapter is the only active reserve navigation layer',()=>{
 assert.doesNotMatch(html,/<script id="substitution-cinematic-interactions">/);
 assert.match(adapter,/id='subxScreen_hub'/);
 assert.ok(adapter.includes("'edit'"));
});
test('edit and archive use separate Muscat-local default date ranges',()=>{
 assert.match(html,/const dateFrom=isEditMount\?today:from\.value/);
 assert.match(html,/const dateTo=isEditMount\?shiftDate\(today,365\):to\.value/);
 assert.match(html,/if\(!from\.value\)from\.value=shiftDate\(today,-365\)/);
 assert.match(html,/if\(!to\.value\)to\.value=today/);
});
test('the canonical picker selection is reused by the absentee checkbox handler instead of opening a second modal',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.match(workflow,/picker\(absentName,"",value=>/);
 assert.match(workflow,/window\.openSubstitutionAbsenceReasonPicker\(absentName,"",resolve\)/);
 assert.match(html,/const sharedReason=window\.__mainReserveAbsenceReasons\?\.\[reasonKey\]/);
});

test('reserve date step shows only the today and distribution-date cards with a native date picker',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.ok(workflow.includes("function installCanonicalReserveDatePicker(dateInput,dateCard,omanToday)"));
 assert.ok(workflow.includes('id="subxDateTomorrowButton"'));
 assert.ok(workflow.includes('id="subxDateFullText"'));
 assert.ok(workflow.includes("enableDirectNativePicker();"));
 assert.ok(workflow.includes('typeof dateInput.showPicker==="function"'));
 assert.ok(workflow.includes("dateInput.showPicker();"));
 assert.ok(workflow.includes('dateInput.classList.add("subx-date-native-api-target")'));
 assert.ok(workflow.includes("// Some embedded/older browser shells expose the method but cannot"));
 assert.ok(workflow.includes('dateInput.classList.add("subx-date-native-overlay")'),"Unsupported browsers must retain a real, tappable date input");
 assert.ok(workflow.includes('dateButton?.setAttribute("aria-hidden","true")'),"The fallback must expose the input rather than duplicate the button to assistive technology");
 assert.ok(workflow.includes("dateInput.addEventListener(\"input\","));
 assert.ok(workflow.includes("dateInput.addEventListener(\"change\",refreshDisplay)"));
 assert.ok(workflow.includes("schoolDay(selected)"));
 assert.ok(workflow.includes("if(initial||!selected||selected<today)"),"The initial distribution date must be reset to today");
 assert.ok(workflow.includes("defaultDistributionDate"));
 assert.ok(workflow.includes("timeZone:\"Asia/Muscat\""));
 assert.ok(workflow.includes("distributionDate.min=today"));
 assert.ok(workflow.includes('distributionDate.addEventListener("input",enforceNoPastDistributionDate,true)'));
 assert.ok(html.includes('id="substitution-date-picker-premium-v1"'));
 assert.ok(html.includes(".subx-date-tomorrow-box"));
 assert.ok(html.includes(".subx-date-picker-host"));
 assert.ok(html.includes(".subx-date-card-enhanced .subx-date-native-overlay"));
 assert.ok(html.includes(".subx-date-card-enhanced .subx-date-native-api-target"));
 assert.ok(html.includes("pointer-events:none!important"),"The API target must leave the visible button clickable");
 assert.ok(html.includes("pointer-events:auto!important"));
 assert.doesNotMatch(workflow,/subxCanonicalDatePicker|data-date-quick|subx-calendar-panel/);
 assert.doesNotMatch(html,/subxCanonicalDatePicker|subx-calendar-panel|subx-date-quick-actions/);
});
test('initial reserve date normalization does not synthesize change events during unrelated app startup',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 const start=workflow.indexOf('const enforceNoPastDistributionDate=()=>{');
 const end=workflow.indexOf('let dateCard=distributionDate.closest',start);
 assert.ok(start>=0&&end>start);
 const normalize=workflow.slice(start,end);
 assert.match(normalize,/distributionDate\.value=today/);
 assert.doesNotMatch(normalize,/dispatchEvent/);
 assert.match(normalize,/addEventListener\("change",enforceNoPastDistributionDate,true\)/);
});
test('period indicator is deliberately enlarged and future active assignments remain in the default edit range',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.ok(workflow.includes(':is(#timetableSubstitutionPanel,#substitutionView) .tt-period-indicator{display:flex;flex-direction:column'));
 assert.ok(workflow.includes('<span>الحصة الحالية</span>'));
 assert.ok(workflow.includes('font-size:2.65rem'));
 assert.ok(workflow.includes('min-height:6.2rem'));
 assert.ok(workflow.includes('end.setUTCDate(end.getUTCDate()+365)'));
});
test('saved group edit actions use the saved assignment date, not the currently selected date',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.match(workflow,/savedRows\[0\]\?\.assignmentDate\|\|timetableSubstitutionGetDate\(\)\.date/);
});

test('active reserve records are reclassified at Muscat midnight and the visible single-screen list refreshes',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.match(workflow,/nextMidnightUtc=Date\.UTC\(today\[0\],today\[1\]-1,today\[2\]\+1,0\)-4\*60\*60\*1000/);
 assert.match(workflow,/new CustomEvent\("reserve:muscat-day-changed"/);
 assert.match(workflow,/if\(reserveIsDailyArchivePanelVisible\(\)\)await window\.timetableDailyLoadArchive/);
 assert.match(html,/addEventListener\('reserve:muscat-day-changed',[\s\S]*current==='edit'[\s\S]*current==='archive'/);
});

test('midnight refresh avoids background archive requests when the legacy archive panel is closed',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.match(workflow,/function reserveIsDailyArchivePanelVisible\(\)/);
 assert.match(workflow,/panel&&!panel\.classList\.contains\("hidden"\)/);
 assert.match(workflow,/if\(reserveIsDailyArchivePanelVisible\(\)\)await window\.timetableDailyLoadArchive/);
});

test('reserve date selection uses Muscat-local dates and keeps the legacy date synchronized',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.ok(workflow.includes('timeZone:"Asia/Muscat"'));
 assert.ok(workflow.includes("distributionDate.min=today"));
 assert.ok(workflow.includes("defaultDistributionDate"));
 assert.ok(workflow.includes("enableDirectNativePicker();"));
 assert.ok(workflow.includes('dateButton?.addEventListener("click",()=>{'));
 assert.ok(workflow.includes("dateInput.showPicker();"));
 assert.ok(workflow.includes("enableDirectNativePicker();"));
 assert.ok(workflow.includes('dateInput.addEventListener("change",refreshDisplay)'));
 assert.ok(workflow.includes("canonicalLegacyDateSync"));
 assert.ok(workflow.includes("nextSchoolDay"));
 const datePicker=workflow.slice(workflow.indexOf("function installCanonicalReserveDatePicker"),workflow.indexOf('const root=$("substitutionView");'));
 assert.doesNotMatch(datePicker,/dispatchEvent/,"date initialization and native date selection must not synthesize user events");
 assert.doesNotMatch(adapter,/data-day="0"|data-day="1"/);
 assert.doesNotMatch(html,/data-day="0"|data-day="1"/);
});
test('edit and archive screens partition saved assignments at the Oman-local date boundary',()=>{
 assert.match(html,/isEditMount=hostId==='subxEditMountArea'/);
 assert.match(html,/isEditMount\s*\?allRows\.filter\(r=>String\(r\.assignmentDate\|\|''\)>=today&&r\.canEdit===true/);
 assert.match(html,/allRows\.filter\(r=>String\(r\.assignmentDate\|\|''\)<today&&r\.status!=='cancelled'/);
 assert.match(html,/timeZone:'Asia\/Muscat'/);
 assert.match(html,/current==='edit'[\s\S]*loadArchive\('subxEditMountArea'\)[\s\S]*current==='archive'[\s\S]*loadArchive\('subxArchiveMountArea'\)/);
});

test('reserve edit/archive state refreshes immediately when the tab returns after Muscat midnight',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.match(workflow,/function reserveRefreshOmanDayIfChanged\(\)/);
 assert.match(workflow,/addEventListener\("focus",reserveRefreshOmanDayIfChanged\)/);
 assert.match(workflow,/addEventListener\("visibilitychange",\(\)=>\{if\(!document\.hidden\)reserveRefreshOmanDayIfChanged\(\);\}\)/);
 assert.match(workflow,/window\.dispatchEvent\(new CustomEvent\("reserve:muscat-day-changed"/);
});

test('the final substitute approval step presents a large, readable current-lesson indicator',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.match(workflow,/\.tt-period-indicator\{display:flex;flex-direction:column/);
 assert.match(workflow,/min-width:10\.5rem;min-height:6\.2rem/);
 assert.match(workflow,/font-size:2\.65rem/);
 assert.match(workflow,/<span>الحصة الحالية<\/span>/);
 assert.match(workflow,/<em>'\+esc\(item\.className\|\|"الشعبة غير محددة"\)\+'<\/em>/);
});

test('the main reserve save handler independently rejects dates before the Oman-local day',()=>{
 const save=html.slice(html.indexOf('window.substitutionSavePlan=async function'),html.indexOf('function buildShareMessage'));
 assert.match(save,/selectedAssignmentDate<omanToday/);
 assert.match(save,/timeZone:"Asia\/Muscat"/);
 assert.match(save,/لا يمكن اعتماد توزيع بتاريخ سابق/);
});

test('canonical reserve panel keeps legacy edit/archive panels hidden behind the single active edit path',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 const start=workflow.indexOf('function mountCanonicalPanel()');
 const end=workflow.indexOf('function restoreCanonicalPanel()',start);
 assert.ok(start>=0&&end>start);
 const mount=workflow.slice(start,end);
 assert.match(mount,/const archiveHost=\$\("subxArchiveMountArea"\)/);
 assert.match(mount,/!\$\("subxEditMountArea"\)/);
 assert.match(mount,/\$\("timetableDailyActivePanel"\)\?\.classList\.add\("hidden"\)/);
 assert.match(mount,/\$\("timetableDailyArchivePanel"\)\?\.classList\.add\("hidden"\)/);
 assert.doesNotMatch(mount,/ttAdminReserveTools|ttDepartmentReserveTools/);
 assert.doesNotMatch(mount,/appendChild/);
 assert.doesNotMatch(workflow,/function installAdminReserveTools|function installDepartmentReserveTools/);
 assert.match(adapter,/id=\"subxEditMountArea\"/);
 assert.match(adapter,/id=\"subxArchiveMountArea\"/);
 assert.doesNotMatch(mount,/subxEditContent|subxArchiveContent/);
});

test('reserve save guard accepts YYYY-MM-DD and rejects only earlier dates',()=>{
 const save=html.slice(html.indexOf('window.substitutionSavePlan=async function'),html.indexOf('function buildShareMessage'));
 assert.match(save,/!\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/.test\(selectedAssignmentDate\)/);
 assert.doesNotMatch(save,/!\/\^\\\\d/);
 assert.ok(/^\d{4}-\d{2}-\d{2}$/.test('2026-11-25'));
 assert.ok('2026-11-25'>='2026-11-25');
 assert.ok(!('2026-11-24'>='2026-11-25'));
});


test('approved reserve PDF is rebuilt from saved department archive rows, not the transient preview',()=>{
 const start=html.indexOf('window.substitutionPrintPdf=async function');
 const end=html.indexOf('window.substitutionLoadStats=async function',start);
 assert.ok(start>=0&&end>start,'The saved-data PDF action must exist');
 const handler=html.slice(start,end);
 assert.ok(handler.includes("action:'timetable_substitution_archive'"));
 assert.ok(handler.includes("dateFrom:date,dateTo:date"));
 assert.ok(handler.includes(".filter(item=>String(item.assignmentDate||'')===date&&item.status!=='cancelled')"));
 assert.ok(handler.includes("timetableDailyPrintArchiveRange(records"));
 assert.ok(!handler.includes("allAssignments"));
});

test('material archive date-range results include the selected current day so its PDF is not empty',()=>{
 const workflow=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const start=workflow.indexOf('async function subxArchiveLoadMode(mode)');
 const end=workflow.indexOf('function subxArchivePrintMode(mode)',start);
 assert.ok(start>=0&&end>start);
 const loader=workflow.slice(start,end);
 assert.ok(loader.includes("date>=from&&date<=to&&row.status!=='cancelled'"));
 assert.ok(!loader.includes('date<today'));
 assert.ok(workflow.includes('id="subx-archive-department-select-contrast"'));
 assert.ok(workflow.includes('#subxArchiveDepartmentSelect option'));
});

test('material archive exposes a current-day PDF that fetches fresh saved rows each time',()=>{
 assert.match(adapter,/id="subxArchiveDepartmentTodayPrint"/);
 assert.match(adapter,/async function subxArchivePrintToday/);
 const start=adapter.indexOf('async function subxArchivePrintToday');
 const end=adapter.indexOf('function subxArchiveMountLegacyTools',start);
 assert.ok(start>=0&&end>start);
 const action=adapter.slice(start,end);
 assert.ok(action.includes("dateFrom:date,dateTo:date,archiveScope:'department'"));
 assert.ok(action.includes("appAuthRequest(payload,token)"));
 assert.ok(action.includes("row.status!=='cancelled'"));
 assert.ok(action.includes("timetableDailyPrintArchiveRange(records"));
 assert.ok(action.includes("اضغط الزر مجدداً لجلب النسخة المحدّثة"));
});

test('absence reasons remain touch-selectable and the custom option is last',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 const options=workflow.match(/const ABSENCE_REASON_OPTIONS=\[([^\]]+)\]/)?.[1]||'';
 assert.ok(options.indexOf('"دورة تدريبية"')<options.indexOf('"أخرى"'));
 assert.ok(options.trim().endsWith('"أخرى"'));
 assert.ok(workflow.includes('modal.querySelectorAll(".tt-absence-reason-option").forEach(option=>'));
 assert.ok(workflow.includes('option.addEventListener("click",()=>{'));
 assert.ok(workflow.includes('radio.dispatchEvent(new Event("change",{bubbles:true}))'));
 assert.ok(!workflow.includes('event.target?.closest?.(".tt-absence-reason-option")'));
 assert.ok(workflow.includes("touch-action:manipulation"));
});

test('PDF removes only the generic other-reason label and preserves custom text',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 const start=workflow.indexOf('function formatReserveAbsenceReasonForPrint(value){');
 const end=workflow.indexOf('function reserveOfficialPrintMarkup(',start);
 assert.ok(start>=0&&end>start);
 const helper=workflow.slice(start,end);
 const format=new Function(helper+'; return formatReserveAbsenceReasonForPrint;')();
 assert.equal(format('أخرى: حفل تخرج'),'حفل تخرج');
 assert.equal(format('أخرى حفل تخرج'),'حفل تخرج');
 assert.equal(format('أخرى - حفل تخرج'),'حفل تخرج');
 assert.equal(format('موعد مستشفى'),'موعد مستشفى');
 assert.equal(format('أخرى'),'أخرى');
 assert.ok(workflow.includes('printAbsenceReason=formatReserveAbsenceReasonForPrint(rawAbsenceReason)'));
});

test('custom absence input is forced white and confirm remains visible with mobile keyboards',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.ok(workflow.includes("background-color:#fff!important;color:#111827!important"));
 assert.ok(workflow.includes("position:sticky;bottom:0"));
 assert.match(workflow,/visualViewport\?\.addEventListener\("resize",syncViewport/);
 assert.ok(workflow.includes("data-absence-reason-confirm"));
 assert.ok(workflow.includes("min-height:44px"));
});

test('teacher names and absence reasons keep strong contrast in dark mode',()=>{
 assert.ok(html.includes("substitution-absentee-dark-contrast-fix"));
 assert.ok(html.includes("html.dark #substitutionView #substitutionAbsenteeList>label>span.min-w-0.flex-1>span:first-child"));
 assert.ok(html.includes("html.dark #substitutionView #substitutionAbsenteeList>label>span.min-w-0.flex-1>[data-subx-absence-reason]"));
});

test('official reserve printing waits for layout and fonts and rejects empty print content',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.ok(workflow.includes("Promise.race([fontReady.catch"));
 assert.ok(workflow.includes("requestAnimationFrame(()=>requestAnimationFrame"));
 assert.ok(workflow.includes(".tt-official-table tbody tr"));
 assert.ok(workflow.includes("body.tt-reserve-print-mode #ttReservePrintRoot,body.tt-reserve-print-mode #ttReservePrintRoot *{visibility:visible!important}"));
});

test('reserve review shows every eligible candidate in the original ranking order',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 const policy=fs.readFileSync(new URL('../supabase/functions/timetable-management/substitution_policy.ts',import.meta.url),'utf8');
 assert.ok(html.includes('function substitutionCandidateOptions(item)'));
 assert.ok(html.includes('item?.additionalCandidateOptions'));
 assert.ok(!html.includes('const visibleOptions=candidates.slice(0,5)'));
 assert.ok(html.includes('data-period-tone'));
 assert.ok(html.includes('subx-candidate-rank'));
 assert.ok(html.includes('reserveCandidateTeachingText(option)'));
 assert.ok(!html.includes('expandedPlanRows.delete(rowIndex)'));
 assert.ok(html.includes('grid-template-columns:repeat(3,minmax(0,1fr))!important'));
 assert.ok(policy.includes('teachingPeriods:[...dailyTeachingPeriods]'));
 assert.ok(policy.includes('teachingPeriods:option.teachingPeriods??[]'));
});
test('absence reason picker has the five requested glass colors and mobile bottom sheet styling',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 for(const color of ['rgba(234,88,12,.14)','rgba(2,132,199,.14)','rgba(190,18,60,.14)','rgba(5,150,105,.14)','rgba(124,58,237,.14)'])assert.ok(workflow.includes(color));
 assert.ok(workflow.includes('align-items:flex-end!important'));
 assert.ok(workflow.includes('background:linear-gradient(135deg,#064E3B,#047857)!important'));
 assert.ok(workflow.includes('data-absence-reason-confirm'));
});


const royalStyle=html.match(/<style id="substitution-royal-twilight-glass-v1">([\s\S]*?)<\/style>/)?.[1]||'';
const royalAdapter=html.match(/<script id="substitution-royal-twilight-glass-adapter-v1">([\s\S]*?)<\/script>/)?.[1]||'';

test('Royal Twilight visual layer is scoped to substitutionView and respects dark mode and reduced motion',()=>{
 assert.ok(royalStyle.length>12000);
 assert.match(royalStyle,/#substitutionView/);
 assert.match(royalStyle,/html\.dark #substitutionView/);
 assert.match(royalStyle,/@media\(prefers-reduced-motion:reduce\)/);
 assert.match(royalStyle,/blur\(22px\) saturate\(155%\)/);
 assert.doesNotMatch(royalStyle,/^\s*(?:body|html|:root)\s*\{/m);
});

test('Royal glass navigation is attached to the real single-screen adapter and reuses its existing screen router',()=>{
 assert.ok(royalAdapter.length>1800);
 assert.match(royalAdapter,/wrapper\.insertBefore\(nav,hub\)/);
 assert.match(royalAdapter,/data-subx-tab/);
 assert.match(royalAdapter,/window\.subxNavigateToScreen\(button\.dataset\.royalTarget,false\)/);
 assert.match(royalAdapter,/window\.substitutionArchiveOnlyMode===true/);
 assert.match(royalAdapter,/aria-selected/);
 assert.match(royalStyle,/position:fixed/);
 assert.match(royalStyle,/env\(safe-area-inset-bottom/);
});

test('Royal period tiles are coloured from the live rendered period number, not hard-coded allocation weights',()=>{
 assert.match(royalAdapter,/subx-review-period-pill b/);
 assert.match(royalAdapter,/periodHues=\[165,185,205,225,250,278,308,338\]/);
 assert.match(royalAdapter,/periodHues\[\(period-1\)%periodHues\.length\]/);
 assert.match(royalStyle,/--royal-period-hue/);
 assert.doesNotMatch(royalAdapter,/getSubstitutionPeriodPoints|effortPoints|substitutionGeneratePlan|substitutionSavePlan|substitutionShareWhatsapp|substitutionPrintPdf/);
});

test('Royal mobile navigation keeps the existing floating action bar above it and leaves safe-area space',()=>{
 assert.match(royalStyle,/@media\(max-width:819px\)/);
 assert.match(royalStyle,/bottom:calc\(84px \+ env\(safe-area-inset-bottom/);
 assert.match(royalStyle,/padding-bottom:calc\(142px \+ env\(safe-area-inset-bottom/);
 assert.match(royalStyle,/@media\(max-width:360px\)/);
});

test('Royal presentation leaves the canonical reserve workflow, save, WhatsApp and PDF handlers in place',()=>{
 assert.match(html,/window\.substitutionGeneratePlan/);
 assert.match(html,/window\.substitutionSavePlan/);
 assert.match(html,/window\.substitutionShareWhatsapp/);
 assert.match(html,/window\.substitutionPrintPdf/);
 assert.match(html,/id="substitution-royal-twilight-glass-adapter-v1"/);
});


test('the mounted reserve statistics panel is unhidden when its single-screen route is activated',()=>{
 assert.match(html,/if\(stats\)\{screens\.stats\.append\(stats\);stats\.classList\.remove\('hidden'\);\}/);
});

test('reserve statistics render real teacher columns for lessons, effort points and covered absence days',()=>{
 const start=html.indexOf('window.substitutionLoadStats=async function(){');
 const end=html.indexOf('// Bind controls on view activation;',start);
 assert.ok(start>=0&&end>start);
 const loader=html.slice(start,end);
 assert.match(loader,/action:'timetable_substitution_stats'/);
 assert.match(loader,/data\.teachers/);
 assert.match(loader,/teacher\.pointsBalance/);
 assert.match(loader,/teacher\.coveredAbsenceDays/);
 assert.match(loader,/teacher\.periods/);
 assert.match(loader,/item\?\.count/);
 assert.match(loader,/حصص الاحتياط لكل معلم/);
 assert.match(loader,/رصيد نقاط الجهد لكل معلم/);
 assert.match(loader,/أيام الغياب المغطاة لكل معلم/);
 assert.match(loader,/new Intl\.NumberFormat\('ar-OM'/);
 assert.match(loader,/لا تمثل حصر جميع أيام غياب المعلمين/);
 assert.doesNotMatch(loader,/calculateSubstitutionWorkloadScore|candidateScore\s*=|getSubstitutionPeriodPoints/);
});
test('reserve navigation opens the date-first workflow and suppresses the duplicate section hub',()=>{
 assert.match(html,/const navItems=\[\['daily','date','التوزيع'/);
 assert.match(html,/go\(window\.substitutionArchiveOnlyMode===true\?'archive':'date',false\)/);
 assert.match(html,/#substitutionView #subxScreen_hub\{display:none!important\}/);
 assert.match(html,/go\(history\.pop\(\)\|\|'date',false\)/);
});
test('candidate cards keep rank and name visible while hiding internal scoring detail',()=>{
 assert.match(html,/#substitutionView \.subx-candidate-fairness\{display:none!important\}/);
 assert.match(html,/#substitutionView \.subx-candidate-name\{color:#102d43!important;font-size:15px/);
 assert.match(html,/subx-candidate-rank/);
 assert.match(html,/reserveCandidateTeachingText\(option\)/);
});
test('the generated plan summary shows coverage counts without the removed fairness board',()=>{
 assert.match(html,/حصص تمت تغطيتها/);
 assert.match(html,/حصص دون بديل/);
 assert.match(html,/نسبة التغطية/);
 assert.doesNotMatch(html,/const fairnessOverview=buildSubstitutionFairnessPanel\(assignments\)/);
});

test('candidate cards display rank, teacher name and only concise occupied-period context',()=>{
 const start=html.indexOf('const candidateCards=candidates.map(function(option,rankIndex){');
 const end=html.indexOf("}).join('');",start);
 assert.ok(start>=0&&end>start);
 const cards=html.slice(start,end);
 assert.match(cards,/rankLabel=rankIndex===0\?'الأنسب':new Intl\.NumberFormat\('en-US'/);
 assert.match(cards,/esc\(option\.teacherName\)/);
 assert.match(cards,/reserveCandidateTeachingText\(option\)/);
 assert.match(cards,/reserveCandidateTeachingMarkup\(option,reserveCandidateTeachingText\(option\)\)/);
 assert.match(html,/subx-candidate-period-list/);
 assert.match(html,/periods\.map\(period=>new Intl\.NumberFormat\('en-US'/);
 assert.match(cards,/اختيار هذا المعلم/);
 assert.doesNotMatch(cards,/candidateScore|effortPoints|pointsBalance|streakPenalty|sameDayPenalty|compensationBalance/);
 assert.doesNotMatch(cards,/مؤشر ترتيب الترشيح|رصيد الجهد السابق|غرامة التتابع/);
});
test('candidate occupied periods are rendered as ascending English-number chips and remain independent of candidate ranking',()=>{
 const helperStart=html.indexOf('function reserveCandidateTeachingMarkup(option,fallbackText){');
 const helperEnd=html.indexOf('function selectSubstitutionPlanCandidate',helperStart);
 assert.ok(helperStart>=0&&helperEnd>helperStart);
 const helper=html.slice(helperStart,helperEnd);
 assert.match(helper,/\.sort\(\(a,b\)=>a-b\)/);
 assert.match(helper,/new Intl\.NumberFormat\('en-US'/);
 assert.match(helper,/subx-candidate-period-list/);
 const renderStart=html.indexOf('function renderPlan(){');
 const renderEnd=html.indexOf('window.substitutionSavePlan',renderStart);
 const render=html.slice(renderStart,renderEnd);
 assert.match(render,/rows\.sort\(\(a,b\)=>Number\(a\.item\.period\)-Number\(b\.item\.period\)\)/);
 assert.match(render,/\['burgundy','emerald','blue','bronze'\]\[slotIndex%4\]/);
 assert.match(render,/const candidates=substitutionCandidateOptions\(item\)/);
 assert.doesNotMatch(render,/candidates\.sort\(/);
}); 
test('reserve edit and archive styling stays scoped and does not override permission-hidden states',()=>{
 assert.match(royalStyle,/#substitutionView #subxEditMountArea/);
 assert.match(royalStyle,/#substitutionView #subxArchiveMountArea/);
 assert.match(royalStyle,/#subxDepartmentArchiveCard/);
 assert.match(royalStyle,/#subxSchoolArchiveCard/);
 assert.match(royalStyle,/subx-edit-open-absent/);
 assert.match(royalStyle,/subx-edit-delete-group/);
 assert.match(royalStyle,/@media\(max-width:640px\)/);
 assert.doesNotMatch(royalStyle,/#subxDepartmentArchiveCard\s*\{\s*display:\s*(?:block|grid|flex)/);
 assert.doesNotMatch(royalStyle,/#subxSchoolArchiveCard\s*\{\s*display:\s*(?:block|grid|flex)/);
});


test('department archive remains hidden in archive-only mode even when ordinary department access exists',()=>{
 assert.match(html,/const archiveOnly=window\.substitutionArchiveOnlyMode===true/);
 assert.match(html,/departmentCard\.classList\.toggle\('hidden',archiveOnly\|\|!\(access\?\.canView===true&&access\?\.canViewDepartmentArchive===true\)\)/);
});

test('archive and edit workflows keep their original server-side permission and editability gates',()=>{
 assert.match(html,/access\?\.canViewDepartmentArchive===true/);
 assert.match(html,/access\?\.canViewSchoolwide===true/);
 assert.match(html,/r\.canEdit===true/);
 assert.match(html,/record\.canDelete===true/);
 assert.match(html,/data-edit-absent-day/);
 assert.match(html,/data-delete-edit-day/);
 assert.match(html,/window\.subxOpenSavedReserveReview/);
 assert.match(html,/window\.timetableDailyCancelAbsentDistribution/);
 assert.match(html,/archiveScope:mode/);
 assert.match(html,/window\.timetableDailyPrintArchiveRange/);
});

test('reserve statistics use persisted teacher period counts without rendering the old period summary',()=>{
 const edge=fs.readFileSync(new URL('../supabase/functions/timetable-management/index.ts',import.meta.url),'utf8');
 const statsStart=edge.indexOf('if(body.action==="timetable_substitution_stats")');
 const statsEnd=edge.indexOf('\n      const absent=',statsStart);
 assert.ok(statsStart>=0&&statsEnd>statsStart);
 const statsHandler=edge.slice(statsStart,statsEnd);
 assert.match(statsHandler,/periodCount:Number\(activeVersion\.period_count\|\|7\)/);
 assert.match(statsHandler,/Array\.from\(\{length:8\},/);
 const loaderStart=html.indexOf('window.substitutionLoadStats=async function(){');
 const loaderEnd=html.indexOf('// Bind controls on view activation;',loaderStart);
 const loader=html.slice(loaderStart,loaderEnd);
 assert.match(loader,/teacher\.periods/);
 assert.match(loader,/item\?\.count/);
 assert.match(loader,/رصيد نقاط الجهد لكل معلم/);
 assert.doesNotMatch(loader,/Number\(data\.periodCount\)|activePeriodCount/);
});test('candidate display consumes server-ranked options without exposing score fields',()=>{
 const start=html.indexOf('function substitutionCandidateOptions(item){');
 const end=html.indexOf('function reserveCandidateTeachingText(option){',start);
 assert.ok(start>=0&&end>start);
 const options=html.slice(start,end);
 assert.match(options,/candidateOptions/);
 assert.match(options,/additionalCandidateOptions/);
 assert.match(options,/seen\.add\(name\)/);
 const cardsStart=html.indexOf('const candidateCards=candidates.map(function(option,rankIndex){');
 const cardsEnd=html.indexOf("}).join('');",cardsStart);
 const cards=html.slice(cardsStart,cardsEnd);
 assert.ok(cardsStart>=0&&cardsEnd>cardsStart);
 assert.doesNotMatch(cards,/candidateScore|effortPoints|pointsBalance|streakPenalty|sameDayPenalty|compensationBalance/);
 assert.match(cards,/rankLabel=rankIndex===0\?'الأنسب':new Intl\.NumberFormat\('en-US'/);
});test('reserve plan summary removes the fairness visualization and keeps operational coverage counts',()=>{
 const metricsStart=html.indexOf('function buildSubstitutionPlanMetrics(assignments,existing,unassignedRows,absentNames){');
 const metricsEnd=html.indexOf('function renderPlan(){',metricsStart);
 assert.ok(metricsStart>=0&&metricsEnd>metricsStart);
 const metrics=html.slice(metricsStart,metricsEnd);
 assert.match(metrics,/assignedCount=planned\.length\+saved\.length/);
 assert.match(metrics,/totalCount=assignedCount\+unassigned\.length/);
 assert.match(metrics,/حصص تمت تغطيتها/);
 assert.match(metrics,/حصص دون بديل/);
 assert.match(metrics,/نسبة التغطية/);
 assert.match(html,/const livePlanMetrics=buildSubstitutionPlanMetrics\(assignments,existing,unassignedRows,currentAbsentNames\)/);
 assert.match(html,/root\.innerHTML=livePlanMetrics\+planContentHtml/);
 assert.doesNotMatch(html,/const fairnessOverview=buildSubstitutionFairnessPanel\(assignments\)/);
});test('changing a reserve candidate re-renders the plan without recalculating or displaying scoring detail',()=>{
 const start=html.indexOf('function selectSubstitutionPlanCandidate(rowIndex,teacherName){');
 const end=html.indexOf('function reopenSubstitutionCandidateOptions',start);
 assert.ok(start>=0&&end>start);
 const handler=html.slice(start,end);
 assert.match(handler,/item\.substituteTeacherName=selected\.teacherName/);
 assert.match(handler,/renderPlan\(\)/);
 assert.match(html,/const candidates=substitutionCandidateOptions\(item\)/);
 assert.match(html,/#substitutionView \.subx-candidate-fairness\{display:none!important\}/);
});test('WhatsApp reserve rows display the actual lesson subject from saved archive records',()=>{
 const start=html.indexOf('function resolveReserveShareSubject(item,archiveRows,absentName,period){');
 const end=html.indexOf('async function buildShareMessage(){',start);
 assert.ok(start>=0&&end>start,'The pure saved-subject resolver must exist before the WhatsApp builder');
 const helper=html.slice(start,end);
 const resolve=new Function('window',helper+'; return resolveReserveShareSubject;')({});
 const archive=[
  {absentTeacherName:'معلم أ',period:2,className:'9/1',subject:'الرياضيات'},
  {absentTeacherName:'معلم أ',period:3,className:'9/2',subject:'العلوم'},
  {absentTeacherName:'معلم ب',period:2,className:'9/1',subject:'اللغة العربية'}
 ];
 assert.equal(resolve({className:'9/1'},archive,'معلم أ',2),'الرياضيات');
 assert.equal(resolve({subject:'اللغة الإنجليزية',className:'9/1'},archive,'معلم أ',2),'اللغة الإنجليزية');
 assert.equal(resolve({className:'9/2'},archive,'معلم أ',3),'العلوم');
 assert.equal(resolve({className:'9/1'},archive,'معلم ب',2),'اللغة العربية');
 assert.equal(resolve({className:'9/1'},archive,'معلم أ',3),'المادة غير محددة في السجل');
 const share=html.slice(html.indexOf('async function buildShareMessage(){'),html.indexOf('window.substitutionShareWhatsapp=async function'));
 assert.match(share,/resolveReserveShareSubject\(item,archiveRows,absentName,period\)/);
 assert.match(share,/📖 \*المادة:\*/);
 assert.match(share,/المادة غير محددة في السجل/);
 assert.match(share,/getReserveAbsentTeacherDepartmentMap\(archiveRows/);
});

test('WhatsApp message builder uses saved department and the exact archived subject for each lesson',async()=>{
 const resolverStart=html.indexOf('function resolveReserveShareSubject(item,archiveRows,absentName,period){');
 const builderStart=html.indexOf('async function buildShareMessage(){',resolverStart);
 const builderEnd=html.indexOf('window.substitutionShareWhatsapp=async function',builderStart);
 const reasonFormatterStart=html.indexOf('function formatReserveShareAbsenceReason(value){');
 const departmentStart=html.indexOf('function getReserveAbsentTeacherDepartmentMap(rows,teacherNames){');
 const departmentEnd=html.indexOf('async function buildShareMessage(){',departmentStart);
 assert.ok(resolverStart>=0&&builderStart>resolverStart&&builderEnd>builderStart);
 assert.ok(reasonFormatterStart>=0&&departmentStart>reasonFormatterStart&&departmentEnd>departmentStart);
 const shareHelpers=html.slice(reasonFormatterStart,departmentStart)+html.slice(resolverStart,builderStart)+html.slice(departmentStart,departmentEnd)+html.slice(builderStart,builderEnd);
 const archive=[
  {absentTeacherName:'معلم أ',absentTeacherDepartment:'الرياضيات',departmentName:'الرياضيات',period:2,className:'9/1',subject:'الرياضيات',absenceReason:'مراجعة مستشفى',assignmentDate:'2026-12-07',status:'assigned'},
  {absentTeacherName:'معلم أ',absentTeacherDepartment:'الرياضيات',departmentName:'الرياضيات',period:3,className:'9/2',subject:'العلوم',assignmentDate:'2026-12-07',status:'assigned'},
  {absentTeacherName:'معلم ب',absentTeacherDepartment:'اللغة العربية',departmentName:'اللغة العربية',period:2,className:'9/1',subject:'اللغة العربية',assignmentDate:'2026-12-07',status:'assigned'}
 ];
 const currentPlan={
  assignments:[
   {absentTeacherName:'معلم أ',period:2,className:'9/1',subject:'',substituteTeacherName:'بديل الرياضيات'},
   {absentTeacherName:'معلم أ',period:3,className:'9/2',subject:'',substituteTeacherName:'بديل العلوم'}
  ],
  existingAssignments:[],
  unassigned:[]
 };
 const factory=new Function('window','currentPlan','currentAbsentNames','getToken','selectedDate','weekdayFor','appAuthRequest','dateLabel',
   shareHelpers+'; return buildShareMessage;');
 const build=factory({},currentPlan,['معلم أ'],()=> 'synthetic-session',()=> '2026-12-07',()=> 'الاثنين',
   async()=>({archive}),()=> '7 ديسمبر 2026');
 const message=await build();
 assert.match(message,/قسم المعلم الغائب:\* `الرياضيات`/);
 assert.match(message,/سبب الغياب:\* `مراجعة مستشفى`/);
 assert.match(message,/المادة:\* `الرياضيات`/);
 assert.match(message,/المادة:\* `العلوم`/);
 assert.match(message,/الصف `9\/1`[\s\S]*بديل الرياضيات/);
 assert.match(message,/الصف `9\/2`[\s\S]*بديل العلوم/);
 assert.doesNotMatch(message,/اللغة العربية/);
});


test('daily and archive WhatsApp reserve messages include the selected absence reason for each teacher',()=>{
 const workflow=fs.readFileSync(new URL('../reserve-workflow.js',import.meta.url),'utf8');
 assert.match(workflow,/absenceReason:String\(rows\.find\(row=>row\.absenceReason&&row\.absenceReason!==\"-\"&&row\.absenceReason!==\"—\"\)\?\.absenceReason\|\|\"\"\)/);
 const formatterStart=workflow.indexOf('function formatReserveAbsenceReason(value){');
 const formatterEnd=workflow.indexOf('// One illustrated reason picker',formatterStart);
 const start=workflow.indexOf('function buildReserveWhatsAppMessage(groups,date,weekday,subject){');
 const end=workflow.indexOf('function formatReservePrintPeriod',start);
 assert.ok(formatterStart>=0&&formatterEnd>formatterStart&&start>formatterEnd&&end>start);
 const formatReason=new Function(workflow.slice(formatterStart,formatterEnd)+'; return formatReserveAbsenceReason;')();
 const build=new Function('formatReserveWeekdayArabic','formatReserveDateArabic','formatReserveWhatsAppDigits','formatReserveAbsenceReason',
   workflow.slice(start,end)+'; return buildReserveWhatsAppMessage;')(
   (date,weekday)=>weekday||'الاثنين',date=>'7 ديسمبر 2026',value=>String(value),formatReason
 );
 const message=build([{absentName:'المعلمة س',absenceReason:'أخرى: ظرف عائلي',rows:[{period:2,className:'9/1',substitute:'معلمة بديلة'}]}],'2026-12-07','الاثنين','قسم الرياضيات');
 assert.match(message,/سبب الغياب:\* `أخرى: ظرف عائلي`/);
 assert.match(message,/المعلمة س/);
});
test('official reserve PDF titles use the actual archived lesson subjects and keep the department visible',()=>{
 const helperStart=html.indexOf('window.reserveArchiveSubjectTitle=function(records,fallback){');
 const helperEnd=html.indexOf('async function buildShareMessage(){',helperStart);
 assert.ok(helperStart>=0&&helperEnd>helperStart,'The shared archive subject title resolver must exist');
 const browserWindow={};
 const resolve=new Function('window',html.slice(helperStart,helperEnd)+'; return window.reserveArchiveSubjectTitle;')(browserWindow);
 assert.equal(resolve([{subject:'الرياضيات'},{subject:'الرياضيات'}],'fallback'),'توزيع احتياط مادة الرياضيات');
 assert.equal(resolve([{subject:'الرياضيات'},{subject:'العلوم'}],'fallback'),'توزيع احتياط مواد: الرياضيات، العلوم');
 assert.equal(resolve([{subject:''},{}],'كشف عام'),'كشف عام');
 const dailyPdf=html.slice(html.indexOf('window.substitutionPrintPdf=async function'),html.indexOf('window.substitutionLoadStats=async function'));
 assert.match(dailyPdf,/reserveArchiveSubjectTitle\(records,'كشف توزيع حصص الاحتياط'\)/);
 assert.match(dailyPdf,/showDepartment:true/);
 const todayStart=html.indexOf('async function subxArchivePrintToday');
 const todayEnd=html.indexOf('function subxArchiveMountLegacyTools',todayStart);
 assert.ok(todayStart>=0&&todayEnd>todayStart);
 const todayPdf=html.slice(todayStart,todayEnd);
 assert.match(todayPdf,/reserveArchiveSubjectTitle\?\.\(records/);
 assert.match(todayPdf,/showDepartment:true/);
 const rangeStart=html.indexOf('function subxArchivePrintMode(mode){');
 const rangeEnd=html.indexOf('function modeIsSchool(mode)',rangeStart);
 assert.ok(rangeStart>=0&&rangeEnd>rangeStart);
 assert.match(html.slice(rangeStart,rangeEnd),/reserveArchiveSubjectTitle\?\.\(state\.records/);
 assert.match(html.slice(rangeStart,rangeEnd),/subjectTitle===title\?title:subjectTitle\+' — '\+departmentName/);
});
