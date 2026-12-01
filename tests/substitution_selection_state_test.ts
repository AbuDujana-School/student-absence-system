const html = await Deno.readTextFile(new URL("../index.html", import.meta.url));
const reserveWorkflow = await Deno.readTextFile(new URL("../reserve-workflow.js", import.meta.url));
const substitutionPolicy = await Deno.readTextFile(new URL("../supabase/functions/timetable-management/substitution_policy.ts", import.meta.url));

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

function section(startMarker: string, endMarker: string): string {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start);
  assert(start >= 0 && end > start, `Missing source section: ${startMarker}`);
  return html.slice(start, end);
}

Deno.test("supporting-department refresh preserves valid selections across all selected departments", () => {
  const load = section("async function timetableLoadOtherDepartmentOptions(", "function timetableGetOtherDepartmentTeacherNames()");
  assert(load.includes("select.multiple?Array.from(select.selectedOptions||[]).map(o=>String(o.value||\"\"))"), "The loader must capture every selected department");
  assert(load.includes("const selectedIds=select.multiple?previousIds:(previous?[previous]:[]);"), "The loader must preserve multi-select department IDs");
  assert(load.includes("departments.filter(item=>selectedIds.includes(String(item.id)))"), "Eligible teachers must be derived from every selected department");
  assert(load.includes("window.substitutionSelectedOtherTeacherNames=new Set([...previousNames].filter(name=>allowedNames.has(name)))"), "Only teachers still eligible in the selected departments may survive a refresh");
  assert(load.includes("if(select.multiple){Array.from(select.options).forEach(o=>o.selected=previousIds.includes(String(o.value)));}"), "The selected departments must be restored after options refresh");
  assert(load.includes('checkbox.type==="checkbox"?checkbox.checked===true:true'), "The legacy toggle and the new multi-select must both remain supported");
});

Deno.test("distribution reads canonical selected-teacher state scoped to all selected departments", () => {
  const getter = section("function getSubstitutionSelectedOtherTeacherNames()", "async function timetablePreviewSubstitutions(");
  assert(getter.includes("window.substitutionSelectedOtherTeacherNames"), "The selected teacher Set must remain the source of truth");
  assert(getter.includes("substitutionOtherDepartmentIds()"), "The getter must resolve all selected departments");
  assert(getter.includes("ids.has(String(d.id))"), "The allowed teacher set must include only selected departments");
  assert(getter.includes("filter(n=>allowed.has(n))"), "Only eligible selected teachers may be sent to distribution");
  assert(getter.includes("if(box.checked)selected.add(n);else selected.delete(n)"), "Current rendered checkboxes must update the canonical Set in both directions");
});

Deno.test("changing selected supporting departments rerenders teachers and removes ineligible selections", () => {
  const render = section("function renderSubstitutionOtherTeacherChoices()", "function getSubstitutionSelectedOtherTeacherNames()");
  const controls = section("function bindOtherDepartmentControls()", "window.openSubstitutionView");
  assert(render.includes("const ids=substitutionOtherDepartmentIds()"), "The picker must read the complete selected department list");
  assert(render.includes("ids.map(id=>window.substitutionOtherDepartmentsData.find"), "Teacher choices must be built from all selected departments");
  assert(render.includes("filter(n=>allowed.has(n))"), "Teachers no longer eligible in selected departments must be removed");
  assert(render.includes("host.dataset.departmentIds=ids.join(\",\")"), "Rendered controls must be tagged with the exact selected department set");
  assert(controls.includes("renderSubstitutionOtherTeacherChoices()"), "Changing departments must refresh the teacher choices");
  assert(controls.includes("substitutionOtherDepartmentIds().length"), "The UI must recognize one or more selected departments");
});

Deno.test("stale checkbox DOM cannot override selections for a different department set", () => {
  const getter = section("function getSubstitutionSelectedOtherTeacherNames()", "async function timetablePreviewSubstitutions(");
  assert(getter.includes("host.dataset.departmentIds===Array.from(ids).join(\",\")"), "Checkboxes may be read only when rendered for the current selected department set");
  assert(getter.includes("window.substitutionSelectedOtherTeacherNames=selected"), "The reconciled selection must be written back to canonical state");
  assert(getter.includes("return [...selected]"), "The getter must return the reconciled canonical selection");
});

Deno.test("renderPlan initializes unassigned rows before composing the empty-plan message", () => {
  const render = section("  function renderPlan(){", "\n  window.substitutionSavePlan");
  const declaration = render.indexOf("const unassignedRows=Array.isArray(currentPlan.unassigned)?currentPlan.unassigned:[];");
  const firstUse = render.indexOf("const noPlanMessage=unassignedRows.length");
  assert(declaration >= 0 && firstUse >= 0 && declaration < firstUse,
    "unassignedRows must be initialized before noPlanMessage reads its length");
  assert(render.indexOf("const unassignedRows=", declaration + 1) === -1,
    "renderPlan must declare unassignedRows only once");
});


Deno.test("reserve review renders all ranked and additional eligible candidates in each isolated period card", () => {
  const render = section("  function renderPlan(){", "\n  window.substitutionSavePlan");
  assert(render.includes("subx-review-absent-head"), "Each absent teacher must have a distinct summary header");
  assert(render.includes("subx-review-period-pill"), "Each lesson must have its own clearly visible period card");
  assert(render.includes("const candidates=allSubstitutionCandidateOptions(item);"), "The visual list must combine primary and additional server-provided candidates");
  assert(render.includes("const visibleOptions=candidates;"), "Every eligible candidate returned by the planner must appear in the period card");
  assert(!render.includes("slice(0,5)"), "The initial period card must not truncate the candidate list");
  assert(render.includes("data-period="), "Each period container must expose its period number for color coding");
  assert(render.includes("reserveCandidateBusyText(option)"), "Candidate cards must display occupied periods supplied by the server");
  assert(render.includes("currentPlan.existingAssignments"), "The absent-teacher period summary must account for saved assignments");
  assert(render.includes("unassignedRows"), "The absent-teacher period summary must account for uncovered lessons");
  assert(!render.includes("السبب:"), "Absence reasons must not crowd the review card header or existing-assignment summary");
});



Deno.test("candidate cards display base teaching periods without mixing in reserve assignments", () => {
  assert(substitutionPolicy.includes("teachingPeriods:Array.from(new Set("), "The planner must expose a read-only list of base timetable teaching periods");
  assert(substitutionPolicy.includes("entry.status??\"teaching\"") && substitutionPolicy.includes("entry.teacherId===option.id"), "The display field must derive only from the teacher's teaching cells");
  assert(html.includes("const sourcePeriods=Array.isArray(option?.teachingPeriods)?option.teachingPeriods:option?.occupiedPeriods;"), "The card must prefer base teaching periods and retain the legacy fallback for saved review rows");
});
Deno.test("allSubstitutionCandidateOptions merges both server candidate tiers without duplicates", () => {
  assert(html.includes("function allSubstitutionCandidateOptions(item){"), "The presentation helper must exist");
  assert(html.includes("Array.isArray(item?.candidateOptions)?item.candidateOptions:[]"), "Primary ranked candidates must be retained");
  assert(html.includes("Array.isArray(item?.additionalCandidateOptions)?item.additionalCandidateOptions:[]"), "Additional manual candidates must be included");
  assert(html.includes("if(!name||seen.has(name))return false;"), "Duplicate or empty teacher names must not create duplicate cards");
});
Deno.test("selecting a candidate collapses only that lesson and keeps the official save actions pending", () => {
  const select = section("function selectSubstitutionPlanCandidate(", "\n  function reopenSubstitutionCandidateOptions(");
  assert(select.includes("allSubstitutionCandidateOptions(item).find"), "A selectable substitute must come from the combined server-provided ranked and additional eligible candidates");
  assert(select.includes("item.substituteTeacherName=selected.teacherName"), "The selected substitute must update the existing plan payload");
  assert(select.includes("expandedPlanRows.delete(rowIndex)"), "Selecting a substitute must collapse that lesson");
  assert(select.includes("pdf.disabled=true") && select.includes("wa.disabled=true"), "PDF and WhatsApp remain disabled until the changed plan is saved");
  const reopen = section("function reopenSubstitutionCandidateOptions(", "\n  function renderSubstitutionCandidateSearchResults(");
  assert(reopen.includes("expandedPlanRows.add(rowIndex)"), "The Change action must reopen the same lesson options");
});

Deno.test("additional teacher search stays within the remaining server-ranked eligible candidates", () => {
  const search = section("function renderSubstitutionCandidateSearchResults()", "\n  function openSubstitutionCandidateSearch(");
  assert(search.includes("allSubstitutionCandidateOptions(item).slice(5)"), "The optional search modal must use the same complete candidate list after the first five");
  assert(search.includes("reserveCandidateBusyText(option)"), "The search results must show each candidate's occupied periods");
  assert(search.includes("toLocaleLowerCase('ar')"), "The additional-candidate list must support Arabic name search");
  const open = section("function openSubstitutionCandidateSearch(", "\n  window.subxCloseCandidateSearch=");
  assert(open.includes("candidateSearchRowIndex=rowIndex"), "The search modal must retain the targeted lesson");
  assert(open.includes("الحصة "), "The search modal must identify the exact period being edited");
});

Deno.test("review redesign preserves the existing atomic save, WhatsApp, and official A4 print pipelines", () => {
  const save = section("window.substitutionSavePlan=async function(){", "\n  function buildShareMessage(){");
  const share = section("window.substitutionShareWhatsapp=function(){", "\n  window.substitutionPrintPdf=async function(){");
  const print = section("window.substitutionPrintPdf=async function(){", "\n  window.substitutionLoadStats=async function(){");
  assert(save.includes("timetable_substitution_batch_save"), "Approval must continue through the existing atomic server action");
  assert(share.includes("buildShareMessage()"), "WhatsApp must use the existing current-plan message builder");
  assert(print.includes("timetableDailyPrintArchiveRange(records"), "PDF must use the saved archive rows and the official A4 reserve archive template");
});

Deno.test("department options use a softer modern glass treatment and the smart action is a responsive circle", () => {
  assert(reserveWorkflow.includes("subxReservePolishedChoiceStyles"), "The dedicated polished choice styles must be installed once");
  assert(reserveWorkflow.includes("background:linear-gradient(145deg,rgba(255,255,255,.97),rgba(242,248,250,.94))"), "The main choices must use soft glass surfaces instead of saturated gradients");
  assert(reserveWorkflow.includes("border-radius:50%!important"), "The smart distribution action must remain circular");
  assert(reserveWorkflow.includes("clamp(116px,35vw,146px)"), "The circular action must scale with the phone viewport");
  assert(reserveWorkflow.includes("subx-smart-generate-label"), "The smart action must carry its own clear Arabic label");
});

Deno.test("WhatsApp uses the requested department/date/absent-teacher/lesson message layout", () => {
  const share = section("function buildShareMessage(){", "\n  window.substitutionShareWhatsapp=function(){");
  assert(share.includes("data-reserve-department-title"), "The department title must be read dynamically from the active school department");
  assert(share.includes("✨ *كـشـف تـوزيـع حـصـص الاحـتـيـاط* ✨"), "The share must use the approved report title");
  assert(share.includes('message+="📚 *المادة:* "+tick+department+tick+"\\n";'), "The selected department must be shown as the subject");
  assert(share.includes('message+="🗓️ *التاريخ:* *"+weekday+"، "+formattedDate+"*\\n\\n";'), "The Arabic weekday and date must be shown in bold");
  assert(share.includes('message+="👤 *"+formatArabicDigits(index+1)+". المعلم الغائب:* "+tick+group.name+tick+"\\n\\n";'), "Each absent teacher must be numbered in Arabic and shown in inline code");
  assert(share.includes('message+="🔹 *الحصة "+periodLabel+"* | الصف "+tick+String(row.className||\'غير محدد\')+tick+"\\n";'), "Each lesson must use the requested bullet and class formatting");
  assert(share.includes('message+="   ↳ *الاحتياط:* *"+String(row.substitute||\'لم يحدد\')+"*\\n\\n";'), "Each substitute must appear bold on its own indented line");
  assert(share.includes("formatArabicDigits(new Intl.NumberFormat('en-US'"), "Period digits must be converted to Arabic digits");
  assert(share.includes("🙏 *شكرًا لتعاونكم وحرصكم الدائم، ونتمنى لكم يومًا دراسيًا موفقًا ومثمرًا.* 🌟"), "The requested closing line must be included");
  assert(!share.includes("*توزيع حصص الاحتياط*") && !share.includes("- الحصة *"), "The previous compact message layout must not return");
  assert(!share.includes("dailyTeachingCount"), "The WhatsApp message must not append teaching-load details");
  assert(!share.includes("إدارة المدرسة"), "The WhatsApp message must not append the old closing line");
});


Deno.test("substitution candidates expose transparent cumulative score and workload reasons",()=>{
  const renderStart=reserveWorkflow.indexOf("window.timetableDailyRenderLessons = function () {");
  const renderEnd=reserveWorkflow.indexOf('host.querySelectorAll("[data-tt-approve]")',renderStart);
  assert(renderStart>=0&&renderEnd>renderStart,"Reserve lesson renderer must exist");
  const render=reserveWorkflow.slice(renderStart,renderEnd);
  assert(render.includes("شفافية ترتيب المرشحين"),"Every ranked candidate must have an expandable transparency card");
  assert(render.includes("candidate.candidateScore"),"Candidate priority score must be displayed");
  assert(render.includes("candidate.pointsBalance"),"Cumulative effort balance must be displayed");
  assert(render.includes("candidate.dailyTeachingCount"),"Daily teaching load must be displayed");
  assert(render.includes("candidate.streakStatus"),"Consecutive-period status must be displayed");
  assert(render.includes("candidate.reasons"),"The reason for the candidate ranking must be displayed");
});

Deno.test("manual candidate changes re-run the batch planner and preserve manual choices",()=>{
  const previewStart=reserveWorkflow.indexOf("async function fetchBatchPreview()");
  const previewEnd=reserveWorkflow.indexOf("window.timetableDailySetBusy = function",previewStart);
  const preview=reserveWorkflow.slice(previewStart,previewEnd);
  assert(preview.includes("manualAssignments: reserveManualChoices"),"Manual choices must be sent to the server-side batch planner");
  const selectStart=reserveWorkflow.indexOf('host.querySelectorAll("[data-tt-substitute]")');
  const selectEnd=reserveWorkflow.indexOf('host.querySelectorAll("[data-tt-approve]")',selectStart);
  const select=reserveWorkflow.slice(selectStart,selectEnd);
  assert(select.includes("window.timetableDailyRefreshAll()"),"A manual choice must refresh the remaining virtual allocations");
});

Deno.test("polished support-department styles remain the final source for shared CSS declarations", () => {
  function cssForStyle(id: string, variable: string): string {
    const idAt = reserveWorkflow.indexOf(id);
    const assignmentAt = reserveWorkflow.indexOf(variable + ".textContent=", idAt);
    const appendAt = reserveWorkflow.indexOf("document.head.appendChild(" + variable + ")", assignmentAt);
    assert(idAt >= 0 && assignmentAt >= 0 && appendAt > assignmentAt, "Missing dynamic style injector: " + id);
    const assignment = reserveWorkflow.slice(assignmentAt, appendAt);
    if (assignment.includes(".join(")) {
      const arrayStart = assignment.indexOf("[") + 1;
      const arrayEnd = assignment.lastIndexOf("].join");
      assert(arrayStart > 0 && arrayEnd >= arrayStart, "Malformed CSS array: " + id);
      return [...assignment.slice(arrayStart, arrayEnd).matchAll(/"(?:\\.|[^"\\])*"/g)]
        .map((match) => JSON.parse(match[0]) as string)
        .join("\n");
    }
    const literal = assignment.match(/=\s*("(?:\\.|[^"\\])*")/s)?.[1];
    if (!literal) throw new Error("Missing CSS text literal: " + id);
    return JSON.parse(literal) as string;
  }
  function hasExactDeclaration(css: string, selector: string, property: string, value: string): boolean {
    let from = 0;
    while (true) {
      const start = css.indexOf(selector + "{", from);
      if (start < 0) return false;
      const bodyStart = start + selector.length + 1;
      const end = css.indexOf("}", bodyStart);
      if (end < 0) return false;
      for (const declaration of css.slice(bodyStart, end).split(";")) {
        const colon = declaration.indexOf(":");
        if (colon < 0) continue;
        const name = declaration.slice(0, colon).trim().toLowerCase();
        const currentValue = declaration.slice(colon + 1).trim().replace(/\s+/g, " ");
        if (name === property && currentValue === value) return true;
      }
      from = end + 1;
    }
  }
  const baseCss = cssForStyle("subxReserveDepartmentChoiceStyles", "style");
  const polishedCss = cssForStyle("subxReservePolishedChoiceStyles", "polish");
  const baseAppend = reserveWorkflow.indexOf("document.head.appendChild(style)", reserveWorkflow.indexOf("subxReserveDepartmentChoiceStyles"));
  const polishedInsert = reserveWorkflow.indexOf('polish.id="subxReservePolishedChoiceStyles"');
  assert(baseAppend >= 0 && polishedInsert > baseAppend, "The polished CSS must be installed after its base styles");
  const prefix = "#subxScreen_smart ";
  const card = prefix + ".subx-department-choice-card";
  const repeatedDeclarations: Array<[string, string, string]> = [
    [prefix + ".subx-department-choice-grid", "display", "grid"],
    [prefix + ".subx-department-choice-grid", "grid-template-columns", "repeat(2,minmax(0,1fr))"],
    [card, "position", "relative"],
    [card, "display", "grid"],
    [card, "align-items", "center"],
    [card, "width", "100%"],
    [card, "min-width", "0"],
    [card, "text-align", "right"],
    [card + ".is-active:after", "content", "'✓'"],
    [card + ".is-active:after", "position", "absolute"],
    [card + ".is-active:after", "width", "25px"],
    [card + ".is-active:after", "height", "25px"],
    [card + ".is-active:after", "display", "grid"],
    [card + ".is-active:after", "place-items", "center"],
    [card + ".is-active:after", "border-radius", "50%"],
    [card + ".is-active:after", "color", "#fff"],
    [card + ".is-active:after", "font-weight", "1000"],
    [card + "[hidden]", "display", "none!important"],
    [prefix + ".subx-department-choice-icon", "display", "grid"],
    [prefix + ".subx-department-choice-icon", "place-items", "center"],
    [card + " .tt-reserve-choice-copy", "display", "grid"],
    [card + " .tt-reserve-choice-copy", "min-width", "0"],
    [prefix + ".subx-department-choice-kicker", "font-size", "10px"],
    [prefix + ".subx-department-choice-kicker", "font-weight", "900"],
    [card + " strong", "font-size", "15px"],
    [card + " strong", "line-height", "1.5"],
    [card + " strong", "font-weight", "1000"],
    [card + " strong", "overflow-wrap", "anywhere"],
    [card + " .tt-reserve-choice-copy small:last-child", "font-size", "11px"],
    [prefix + ".subx-department-choice-action", "grid-column", "1/-1"],
    [prefix + ".subx-department-choice-action", "display", "flex"],
    [prefix + ".subx-department-choice-action", "justify-content", "center"],
    [prefix + ".subx-department-choice-action", "align-items", "center"],
    [prefix + ".subx-department-choice-action", "gap", "8px"],
    [prefix + ".subx-department-choice-action", "min-height", "38px"],
    [prefix + ".subx-department-choice-action", "border-radius", "13px"],
    [prefix + ".subx-department-choice-action", "font-weight", "900"],
    [prefix + ".subx-department-choice-grid", "grid-template-columns", "1fr"],
    [card, "padding", "14px"]
  ];
  for (const [selector, property, value] of repeatedDeclarations) {
    assert(!hasExactDeclaration(baseCss, selector, property, value),
      "The base injector must not repeat a declaration owned by the polished layer: " + selector + " / " + property);
    assert(hasExactDeclaration(polishedCss, selector, property, value),
      "The polished layer must preserve the effective declaration: " + selector + " / " + property);
  }
});


Deno.test("reserve manual overflow remains separate from ranking and candidate names are high contrast",()=>{
  assert(reserveWorkflow.includes("additionalCandidateOptions"),"The reserve renderer must preserve overflow choices returned by the planner");
  assert(reserveWorkflow.includes("باقي المعلمين — اختيار يدوي"),"The selector must expose a distinct manual overflow group");
  assert(reserveWorkflow.includes("candidateOptions||[]),...(item.additionalCandidateOptions||[])"),
    "Manual selection validation must accept only returned ranked or overflow candidates");
  assert(reserveWorkflow.includes("color:#0f172a;font-weight:800"),"The candidate dropdown must use dark, bold, high-contrast text");
  assert(reserveWorkflow.includes("reserveReportSubjectFromGroups(groups,await reservePrintActorSubject())"),
    "Official PDFs must derive the subject from the actual report rows before using a fallback label");
  assert(reserveWorkflow.includes("const detectedSubjects=[...new Set(visibleGroups.flatMap")&&reserveWorkflow.includes("const subjectLabels=detectedSubjects.length?detectedSubjects"),
    "WhatsApp must use subject values from the actual timetable rows rather than a department label");
  assert(reserveWorkflow.includes('departmentName:String(rows.find(row=>row.departmentName)?.departmentName||"")'),
    "The daily share groups must retain the absent teacher's department");
});
