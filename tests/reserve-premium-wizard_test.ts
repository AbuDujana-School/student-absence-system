const reserveWorkflow = await Deno.readTextFile(new URL("../reserve-workflow.js", import.meta.url));
const indexHtml = await Deno.readTextFile(new URL("../index.html", import.meta.url));
const timetableEndpoint = await Deno.readTextFile(new URL("../supabase/functions/timetable-management/index.ts", import.meta.url));

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

Deno.test("reserve workspace presents a premium four-step date-first flow", () => {
  for (const step of ["1", "2", "3", "4"]) {
    assert(reserveWorkflow.includes('data-premium-step="' + step + '"'), "Missing reserve wizard step " + step);
  }
  assert(reserveWorkflow.includes("ttPremiumDateCard"), "The date must have its own first-step card");
  assert(reserveWorkflow.includes("ttPremiumAbsentCard"), "Absentee selection must be a separate progressive step");
  assert(reserveWorkflow.includes("absentCard.hidden=!hasDate"), "Absentee selection must remain hidden until a date is selected");
  assert(reserveWorkflow.includes("Array.isArray(timetableDailyAbsentTeachers)&&timetableDailyAbsentTeachers.length>0"), "The stepper must read the live shared absentee selection state");
  assert(reserveWorkflow.includes("tt-premium-step-icon"), "The wizard must use prominent step icons");
  assert(reserveWorkflow.includes("installPremiumReserveExperience(panel)"), "The premium workflow must be installed on the live reserve panel");
});

Deno.test("visible reserve date step uses one clickable Arabic date card and a native picker", () => {
  assert(reserveWorkflow.includes("function installCanonicalReserveDatePicker(dateInput,dateCard,omanToday)"), "The date step must install inside the canonical reserve integration");
  assert(reserveWorkflow.includes('id="subxDateTomorrowButton"'), "The distribution date box is missing");
  assert(reserveWorkflow.includes('id="subxDateFullText"'), "The full Arabic date is missing");
  assert(reserveWorkflow.includes("enableDirectNativePicker();"), "Browsers without showPicker must retain the direct native hit target");
  assert(reserveWorkflow.includes("typeof dateInput.showPicker===\"function\""), "Modern browsers must use the native showPicker API");
  assert(reserveWorkflow.includes("dateInput.showPicker();"), "The date card must open the native picker from a real button click");
  assert(reserveWorkflow.includes("subx-date-native-api-target"), "The API target must remain rendered without intercepting clicks");
  assert(reserveWorkflow.includes("defaultDistributionDate=()=>todayValue()"), "The default distribution date must be today in Muscat time");
  assert(reserveWorkflow.includes("schoolDay(selected)"), "Manually selected Friday and Saturday dates must still be normalized");
  assert(reserveWorkflow.includes("distributionDate.min=today"), "The original date input must preserve its no-past guard");
  assert(reserveWorkflow.includes('distributionDate.addEventListener("input",enforceNoPastDistributionDate,true)'), "The no-past guard must remain active for native date changes");
  assert(reserveWorkflow.includes('dateInput.addEventListener("change",refreshDisplay)'), "Selecting a date must refresh the visible full-date text");
  assert(indexHtml.includes('id="substitution-date-picker-premium-v1"'), "The date boxes must have responsive light/dark styles");
  assert(!reserveWorkflow.includes("subx-date-today-box")&&!reserveWorkflow.includes("subxTodayDateText"), "The duplicate white today card must not be rendered");
  assert(reserveWorkflow.includes('<span class="subx-date-box-caption">اضغط لاختيار التاريخ</span>'), "The single date card must clearly invite date selection");
  assert(indexHtml.includes(".subx-date-tomorrow-box"), "The single clickable date card needs responsive visual styles");
  assert(indexHtml.includes("@media(max-width:420px)"), "The single date card must adapt to narrow phones");
  assert(!indexHtml.includes(".subx-calendar-panel") && !indexHtml.includes(".subx-date-quick-actions"), "The old calendar and quick-date controls must be removed");
});

Deno.test("saved reserve cards use a prominent period indicator", () => {
  assert(reserveWorkflow.includes(":is(#timetableSubstitutionPanel,#substitutionView) .tt-period-indicator{display:flex;flex-direction:column"), "The period indicator styles must apply to the visible canonical reserve workspace");
  assert(reserveWorkflow.includes("font-size:2.65rem"), "The period number must be large and visually prominent");
});

Deno.test("supporting teachers can be selected from multiple departments", () => {
  assert(reserveWorkflow.includes('multiple class="hidden"'), "The department ID control must preserve multiple selections behind the visual picker");
  assert(reserveWorkflow.includes("timetableDailyOtherDepartmentChoices"), "Departments must be shown as visible selectable cards");
  assert(reserveWorkflow.includes("selectedOtherDepartmentIds"), "The UI must track the selected department set");
  assert(reserveWorkflow.includes("otherDepartmentIds:selectedOtherDepartmentIds()"), "Preview and save payloads must include all selected departments");
  const batchPreviewStart = reserveWorkflow.indexOf("async function fetchBatchPreview()");
  const batchPreviewEnd = reserveWorkflow.indexOf("window.timetableDailySetBusy", batchPreviewStart);
  const batchPreview = reserveWorkflow.slice(batchPreviewStart, batchPreviewEnd);
  assert(batchPreview.includes("otherDepartmentIds:selectedOtherDepartmentIds()"), "Batch preview must send every selected supporting department to the server");
  assert(reserveWorkflow.includes("reserveOtherDepartments.filter(item=>selectedIds.includes(String(item.id)))"), "Teacher cards must be rendered for every selected department");
  assert(reserveWorkflow.includes("data-select-all-department"), "Each department must provide a select-all control");
  assert(reserveWorkflow.includes("data-clear-department"), "Each department must provide a clear-all control");
  assert(reserveWorkflow.includes("data-other-teacher-name"), "Individual supporting teachers must remain selectable");
  assert(reserveWorkflow.includes("reserveOtherDepartmentIds"), "Multiple department selections must survive draft persistence");
});

Deno.test("server validates each supporting teacher against the explicitly selected departments", () => {
  assert(timetableEndpoint.includes("const otherDepartmentIds=Array.isArray(body.otherDepartmentIds)"), "The endpoint must accept the selected department ID array");
  assert(timetableEndpoint.includes("otherDepartmentIds.includes(String(teacher.departmentId||\"\")"), "Each external teacher must belong to one of the selected departments");
  assert(timetableEndpoint.includes("otherDepartmentIds.includes(String(substituteTeacher.departmentId||\"\")"), "Single and batch saves must validate the selected supporting teacher");
  assert(timetableEndpoint.includes("(includeOtherDepartments&&otherDepartmentIds.includes(String(teacher.departmentId||\"\")"), "The smart candidate pool must include only explicitly selected external teachers");
});

Deno.test("the primary reserve route displays the authenticated coordinator department dynamically", () => {
  assert(reserveWorkflow.includes("result.actorDepartmentName"), "The reserve screen must read the department returned for the authenticated actor");
  assert(reserveWorkflow.includes("التوزيع لمعلمي قسم "), "The primary route title must include the resolved department name");
  assert(reserveWorkflow.includes("try{await loadOtherDepartments();}catch{}"), "The authenticated department must load on explicit entry to the primary reserve route");
  assert(timetableEndpoint.includes("actorDepartmentName:principal.type===\"admin\"?\"\":String(actor?.departmentName||\"\").trim()"), "The endpoint must derive the department from the authenticated teacher directory record");
});


Deno.test("department choice cards are mounted in the visible single-screen smart route", () => {
  assert(reserveWorkflow.includes('const smartScreen=$("subxScreen_smart");'), "Department choices must target the visible smart screen");
  assert(reserveWorkflow.includes('grid.id="subxReserveDepartmentChoiceCards"'), "The canonical smart screen must create its own department choice cards");
  assert(reserveWorkflow.includes('smartScreen.insertBefore(grid,deptWrap)'), "Department choices must be inserted into the visible smart screen, not the hidden legacy panel");
  assert(reserveWorkflow.includes('data-reserve-scope="local"'), "The primary department route must be selectable");
  assert(reserveWorkflow.includes('data-reserve-scope="external"'), "The supporting departments route must be selectable");
  assert(reserveWorkflow.includes('loadOtherDepartments()'), "The primary department label must resolve from the authenticated coordinator record");
  assert(reserveWorkflow.includes('grid.dataset.scope==="external"&&canExpand'), "The supporting department picker must only appear after explicit selection");
  assert(reserveWorkflow.includes('subx-smart-generate-button'), "The actual smart distribution action must be emphasized in the visible smart screen");
});


Deno.test("supporting departments and their teachers are selectable through visible cards", () => {
  assert(reserveWorkflow.includes('departmentCardsHost.id="subxReserveDepartmentCards"'), "The canonical smart screen must render supporting departments as cards");
  assert(reserveWorkflow.includes('data-canonical-department-id'), "Each supporting department card must have an independent selection control");
  assert(reserveWorkflow.includes('data-department-bulk="all"'), "The department cards must provide a select-all action");
  assert(reserveWorkflow.includes('data-department-bulk="clear"'), "The department cards must provide a clear-all action");
  assert(reserveWorkflow.includes("section.dataset.canonicalTeacherDepartment"), "Selected departments must render separate teacher groups");
  assert(reserveWorkflow.includes('data-teacher-group-action="all"'), "Each teacher group must allow selecting all its teachers");
  assert(reserveWorkflow.includes('data-teacher-group-action="clear"'), "Each teacher group must allow clearing its teacher selection");
  assert(indexHtml.includes("getSubstitutionSelectedOtherTeacherNames()"), "The canonical distribution and save handlers must consume the selected supporting teachers");
});

Deno.test("the custom absence reason may be left empty", () => {
  assert(reserveWorkflow.includes('const value=choice==="أخرى"?(custom?"أخرى: "+custom:"أخرى"):choice;'), "Selecting أخرى without text must remain valid");
  assert(reserveWorkflow.includes('"مرضية":{label:"إجازة مرضية"'), "Legacy مرضية values remain available with the familiar display label");
  assert(reserveWorkflow.includes('"طارئة":{label:"ظرف طارئ"')&&reserveWorkflow.includes('"دورة تدريبية":{label:"دورة تدريبية"'), "Emergency and training reasons remain available with clearer display wording");
  assert(reserveWorkflow.includes('"موعد مستشفى":{label:"موعد طبي / مراجعة مستشفى"'), "Hospital appointment reason remains available with clearer display wording");
  assert(reserveWorkflow.includes('"مهمة رسمية":{label:"مهمة رسمية / تكليف مدرسي"'), "Official school duties must have a clear reason option");
  assert(reserveWorkflow.includes('"مناسبة مدرسية":{label:"مناسبة مدرسية / حفل تخرج"'), "School events and graduation ceremonies must have a clear reason option");
});


Deno.test("saved reserve assignments remain editable through the Muscat assignment day", () => {
  assert(timetableEndpoint.includes("isSubstitutionAssignmentEditableUntilDayEnd"), "The API must use the assignment-day edit window");
  assert(timetableEndpoint.includes('import { isSubstitutionDayOpen } from "./reserve_edit_window.ts";'), "The edit window must use the shared Muscat-day helper");
  assert(timetableEndpoint.includes("return isSubstitutionDayOpen(assignmentDate);"), "The edit window must include the full valid assignment day and future dates");
  assert(timetableEndpoint.includes("لا يمكن لمنسق الاحتياط اختيار تاريخ سابق"), "Coordinators must not create or preview reserve plans for past dates");
});


Deno.test("batch save refreshes the edit list and includes the saved assignment date", () => {
  const start = reserveWorkflow.indexOf("window.timetableDailySaveBatch = async function ()");
  const end = reserveWorkflow.indexOf("window.timetableDailyToggleArchive", start);
  assert(start >= 0 && end > start, "The canonical batch-save handler must exist");
  const flow = reserveWorkflow.slice(start, end);
  assert(flow.includes('archiveTo&&(!archiveTo.value||archiveTo.value<date)'), "The archive query must extend through the exact date saved, including future dates");
  assert(flow.includes('archiveFrom&&(!archiveFrom.value||archiveFrom.value>date)'), "The archive query start must not exclude the just-saved date");
  assert(flow.includes("await window.subxLoadEditableAssignments();"), "The dedicated edit screen must refresh after a confirmed batch save");
});


Deno.test("saved reserve WhatsApp messages use the approved Arabic report layout", () => {
  const start = indexHtml.indexOf("async function buildShareMessage(){");
  const end = indexHtml.indexOf("window.substitutionShareWhatsapp=async function()", start);
  assert(start >= 0 && end > start, "The active saved-plan WhatsApp builder must exist");
  const builder = indexHtml.slice(start, end);

  assert(builder.includes('let message="✨ *كـشـف تـوزيـع حـصـص الاحـتـيـاط* ✨\\n";'), "The WhatsApp message must use the approved report title");
  assert(builder.includes('message+="🏫 *مدرسة أبو دجانة الأنصاري*\\n";'), "The school heading must be included");
  assert(builder.includes("getReserveAbsentTeacherDepartmentMap(archiveRows,orderedGroups.map(group=>group.name))"), "The absent teacher's department must be read from the saved assignment archive");
  assert(builder.includes('message+="📚 *قسم المعلم الغائب:* "+tick+absentTeacherDepartment+tick+"\\n\\n";'), "The WhatsApp summary must show the absent teacher's own department");
  assert(builder.includes('message+="🗓️ *التاريخ:* *"+weekday+"، "+formattedDate+"*\\n\\n";'), "The Arabic weekday and formatted date must be bold");
  assert(builder.includes('message+="👤 *"+formatArabicDigits(index+1)+". المعلم الغائب:* "+tick+group.name+tick+"\\n";'), "Absent teachers must be numbered with Arabic digits and wrapped in backticks");
  assert(builder.includes('message+="🔹 *الحصة "+periodLabel+"* | الصف "+tick+String(row.className||\'غير محدد\')+tick+"\\n";'), "Lessons and classes must use the requested bullet and class formatting");
  assert(builder.includes('message+="   ↳ *الاحتياط:* *"+String(row.substitute||\'لم يحدد\')+"*\\n\\n";'), "Substitute names must be bold on the indented follow-up line");
  assert(builder.includes("━━━━━━━━━━━━━━━━━━"), "The message must include the section dividers");
  assert(builder.includes("🙏 *شكرًا لتعاونكم وحرصكم الدائم، ونتمنى لكم يومًا دراسيًا موفقًا ومثمرًا.* 🌟"), "The requested closing line must be included");
  assert(builder.includes("formatArabicDigits(row.period)") || builder.includes("formatArabicDigits(new Intl.NumberFormat"), "Period numbers must use Arabic digits");
  assert(builder.includes("group.rows.sort((first,second)=>first.period-second.period)"), "Lessons must be sorted in ascending period order");
  assert(!builder.includes("*توزيع حصص الاحتياط*") && !builder.includes("- الحصة *"), "The previous compact WhatsApp template must not return");

  const shareStart = indexHtml.indexOf("window.substitutionShareWhatsapp=async function()");
  const shareEnd = indexHtml.indexOf("window.substitutionPrintPdf=async function()", shareStart);
  assert(shareStart >= 0 && shareEnd > shareStart, "The visible saved-plan WhatsApp action must exist");
  assert(indexHtml.slice(shareStart, shareEnd).includes("await buildShareMessage()") && indexHtml.slice(shareStart, shareEnd).includes("encodeURIComponent(message)"), "The saved-plan WhatsApp action must await and encode the corrected builder output");
});


Deno.test("reserve review visually groups absent teacher identity and shows each lesson as a distinct ordered card", () => {
  const start = indexHtml.indexOf("function renderPlan(){");
  const end = indexHtml.indexOf("async function fetchSavedReserveReviewState", start);
  assert(start >= 0 && end > start, "The live reserve plan renderer must exist");
  const renderer = indexHtml.slice(start, end);
  assert(renderer.includes("rows.sort((a,b)=>Number(a.item?.period||0)-Number(b.item?.period||0))"), "Lessons must be displayed in ascending order within each absent-teacher group");
  assert(renderer.includes("subx-review-absent-subject"), "The absent teacher subject must appear beside the absent teacher name");
  assert(renderer.includes("subx-review-period-pill"), "Every lesson must retain its own prominent period title");
  assert(!renderer.includes("subx-review-subject-pill"), "The lesson subject must not be repeated inside every lesson card");
  assert(renderer.includes("new Intl.NumberFormat('en-US').format(periodNumber)"), "Lesson numbers must use English digits");
  assert(renderer.includes("rankIndex===0?'الأنسب':new Intl.NumberFormat('en-US').format(rankIndex+1)"), "The first ranked substitute must be labelled best and remaining ranks use English digits");
  assert(renderer.includes("substitutionCandidateOptions(item)"), "The renderer must continue consuming the complete existing available-candidate list");
  assert(renderer.includes("style=\"--royal-period-hue:'+periodHue+'\""), "Each lesson card must receive its own visual color identity");
  assert(indexHtml.includes('id="reserve-period-cards-clarity-v2"'), "The new visual refinement stylesheet must be present");
});
