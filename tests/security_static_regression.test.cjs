const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");

function listFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(fullPath) : [fullPath];
  });
}

test("every external GitHub Actions dependency is pinned to an immutable commit or image digest", () => {
  const workflowRoot = path.join(repoRoot, ".github", "workflows");
  const workflowFiles = listFiles(workflowRoot).filter((file) => /\.ya?ml$/i.test(file));
  assert.ok(workflowFiles.length > 0, "workflow YAML files must exist");

  const references = [];
  for (const file of workflowFiles) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      const match = line.match(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/);
      if (match) references.push({ file: path.relative(repoRoot, file), line: index + 1, value: match[1] });
    });
  }

  assert.ok(references.length > 0, "at least one GitHub Action reference must be checked");
  const violations = [];
  for (const reference of references) {
    const value = reference.value;
    if (value.startsWith("./")) continue;
    if (value.startsWith("docker://")) {
      if (!/@sha256:[a-f0-9]{64}$/i.test(value)) violations.push(reference);
      continue;
    }
    const at = value.lastIndexOf("@");
    const immutableRef = at >= 0 ? value.slice(at + 1) : "";
    if (!/^[a-f0-9]{40}$/i.test(immutableRef)) violations.push(reference);
  }

  assert.deepEqual(
    violations,
    [],
    "External workflow actions must use a full 40-character commit SHA (and Docker actions a SHA-256 digest).",
  );
});

test("cross-duty movement dialog renders teacher and target values only through safe DOM text APIs", () => {
  const editor = fs.readFileSync(path.join(repoRoot, "exam-command-interactive-editor.js"), "utf8");
  const start = editor.indexOf("function previewCrossDutyMovement(");
  const end = editor.indexOf("function captureCrossDutyUndoEntry(", start);
  assert.ok(start >= 0 && end > start, "could not isolate cross-duty dialog renderer");
  const source = editor.slice(start, end);

  assert.doesNotMatch(source, /insertAdjacentHTML|\.innerHTML\s*=|\.outerHTML\s*=/);
  assert.match(source, /sourceLabel\.textContent\s*=\s*String\(sourceName\|\|source\.teacherId\)/);
  assert.match(source, /targetLabel\.textContent\s*=\s*target\.kind/);
  assert.match(source, /displacedLabel\.textContent\s*=\s*String\(displaced\)/);
  assert.match(source, /details\.append\(/);
  assert.match(source, /document\.createTextNode\('المصدر: '\)/);
});

test("cross-day target picker uses textContent for names, labels, schedules and warnings", () => {
  const editor = fs.readFileSync(path.join(repoRoot, "exam-command-interactive-editor.js"), "utf8");
  const start = editor.indexOf("function showCrossDayTargetPicker(");
  const end = editor.indexOf("function matrixCardDropIssue(", start);
  assert.ok(start >= 0 && end > start, "could not isolate cross-day picker renderer");
  const source = editor.slice(start, end);

  assert.doesNotMatch(source, /insertAdjacentHTML|\.innerHTML\s*=|\.outerHTML\s*=/);
  for (const expression of [
    /heading\.textContent\s*=/,
    /schedule\.textContent\s*=/,
    /status\.textContent\s*=/,
    /warning\.textContent\s*=/,
    /teacherLabel\.textContent\s*=/,
    /targetDateLabel\.textContent\s*=/,
  ]) assert.match(source, expression);
  assert.match(source, /setAttribute\('data-editor-crossday-uid'/);
  assert.match(source, /setAttribute\('data-editor-crossday-slot'/);
  assert.match(source, /button\.append\(heading,schedule\)/);
});




test("frontend Student Affairs security actions are implemented by the current Edge handler", () => {
  const frontend = fs.readFileSync(path.join(repoRoot, "index.html"), "utf8");
  const edge = fs.readFileSync(path.join(repoRoot, "supabase", "functions", "student-affairs", "index.ts"), "utf8");
  const actions = [
    "app_data_gateway_read",
    "app_data_gateway_delta",
    "app_data_gateway_write",
    "admin_pin_sync",
    "admin_rotate_pin",
    "admin_force_rotate_pin",
    "teacher_change_own_pin",
    "teacher_rotate_own_pin",
    "admin_rotate_beneficiary_pin",
    "app_duty_report_write",
    "admin_create_beneficiary",
    "admin_update_beneficiary",
    "admin_delete_beneficiary",
  ];

  for (const action of actions) {
    const frontendCallsAction =
      frontend.includes('action: "' + action + '"') ||
      frontend.includes("action: '" + action + "'");
    const edgeHandlesAction =
      edge.includes('body?.action === "' + action + '"') ||
      edge.includes("body?.action === '" + action + "'") ||
      edge.includes('body.action === "' + action + '"') ||
      edge.includes("body.action === '" + action + "'");

    assert.ok(frontendCallsAction, "frontend must call the documented action: " + action);
    assert.ok(edgeHandlesAction, "Student Affairs Edge handler must implement: " + action);
  }

  assert.ok(edge.includes("handleDutyReportWrite(req, body, writeDependencies)"));
  assert.ok(edge.includes("async function writeAppDataGateway(req: Request, body: any)"));
  assert.ok(edge.includes("handleAppDataGatewayWrite(req, body, {"));
});

test("beneficiary permission updates reject PIN material and use the dedicated rate-limited reset path", () => {
  const edge = fs.readFileSync(
    path.join(repoRoot, "supabase", "functions", "student-affairs", "index.ts"),
    "utf8",
  );

  const updateStart = edge.indexOf('if (body?.action === "admin_update_beneficiary"');
  const updateEnd = edge.indexOf('\n  if (body?.action ===', updateStart + 1);
  assert.ok(updateStart >= 0 && updateEnd > updateStart, "could not isolate beneficiary update handler");
  const updateHandler = edge.slice(updateStart, updateEnd);

  assert.ok(updateHandler.includes(
    "if (!isDelete && (body.pin_hash !== undefined || body.pin_salt !== undefined))",
  ));
  assert.ok(!updateHandler.includes("pinHash = body.pin_hash"));
  assert.ok(!updateHandler.includes("pinSalt = body.pin_salt"));

  const rotateStart = edge.indexOf('if (body?.action === "admin_rotate_beneficiary_pin")');
  const rotateEnd = edge.indexOf('\n  if (body?.action ===', rotateStart + 1);
  assert.ok(rotateStart >= 0 && rotateEnd > rotateStart, "could not isolate beneficiary PIN reset handler");
  const rotateHandler = edge.slice(rotateStart, rotateEnd);

  assert.ok(rotateHandler.includes("rateLimit(req)"));
  assert.ok(rotateHandler.includes("isAppPinAlreadyAssigned(newPin)"));
  assert.ok(rotateHandler.includes("pbkdf2("));
  assert.ok(rotateHandler.includes("admin_manage_beneficiary_academic_guarded"));
  assert.ok(rotateHandler.includes("sessions_revoked: true"));
});


test("browser-facing production Edge Functions allow only the official GitHub Pages origin", () => {
  const allowedOrigin = "https://abudujana-school.github.io";
  const functionNames = [
    "student-affairs",
    "exam-control",
    "timetable-management",
    "academic-performance",
    "morning-assembly-lateness",
    "teacher-push-subscriptions",
  ];

  for (const functionName of functionNames) {
    const source = fs.readFileSync(
      path.join(repoRoot, "supabase", "functions", functionName, "index.ts"),
      "utf8",
    );
    assert.ok(
      source.includes('"Access-Control-Allow-Origin": "' + allowedOrigin + '"') ||
      source.includes('"Access-Control-Allow-Origin":"' + allowedOrigin + '"'),
      functionName + " must allow the official school origin",
    );
    assert.doesNotMatch(
      source,
      /["']Access-Control-Allow-Origin["']\s*:\s*["']\*["']/,
      functionName + " must not allow every browser origin",
    );
  }

  const cronOnly = fs.readFileSync(
    path.join(repoRoot, "supabase", "functions", "send-teacher-lesson-notifications", "index.ts"),
    "utf8",
  );
  assert.doesNotMatch(cronOnly, /["']Access-Control-Allow-Origin["']\s*:\s*["']\*["']/);
  assert.match(cronOnly, /x-cron-secret/);
});



test("main PWA shell does not initialize the unused Supabase Auth SDK", () => {
  const html = fs.readFileSync(path.join(repoRoot, "index.html"), "utf8");
  const serviceWorker = fs.readFileSync(path.join(repoRoot, "sw.js"), "utf8");

  assert.doesNotMatch(html, /supabase-js@/i);
  assert.doesNotMatch(html, /window\.supabase\.createClient/);
  assert.doesNotMatch(html, /installSupabaseAuthDiagnostics/);
  assert.doesNotMatch(html, /\bsb\s*\?\.auth/);

  // Online requests remain on the dedicated app-session / fetch transport.
  assert.match(html, /function appAuthRequest\(/);
  assert.match(html, /async function fetchAllPaginated\(/);
  assert.match(html, /action:\s*["']app_data_gateway_read["']/);

  // Only the app-shell cache is rotated; offline data stores are untouched.
  assert.match(serviceWorker, /CACHE_NAME\s*=\s*["']abudujana-app-v441["']/);
  assert.match(serviceWorker, /RUNTIME_CACHE\s*=\s*["']abudujana-static-v265["']/);
});

test("frontend Student Affairs security actions are implemented by the current Edge handler", () => {
  const frontend = fs.readFileSync(path.join(repoRoot, "index.html"), "utf8");
  const edge = fs.readFileSync(path.join(repoRoot, "supabase", "functions", "student-affairs", "index.ts"), "utf8");
  const actions = [
    "app_data_gateway_read",
    "app_data_gateway_delta",
    "app_data_gateway_write",
    "admin_pin_sync",
    "admin_rotate_pin",
    "admin_force_rotate_pin",
    "teacher_change_own_pin",
    "teacher_rotate_own_pin",
    "admin_rotate_beneficiary_pin",
    "app_duty_report_write",
    "admin_create_beneficiary",
    "admin_update_beneficiary",
    "admin_delete_beneficiary",
  ];

  for (const action of actions) {
    const frontendCallsAction =
      frontend.includes('action: "' + action + '"') ||
      frontend.includes("action: '" + action + "'");
    const edgeHandlesAction =
      edge.includes('body?.action === "' + action + '"') ||
      edge.includes("body?.action === '" + action + "'") ||
      edge.includes('body.action === "' + action + '"') ||
      edge.includes("body.action === '" + action + "'");

    assert.ok(frontendCallsAction, "frontend must call the documented action: " + action);
    assert.ok(edgeHandlesAction, "Student Affairs Edge handler must implement: " + action);
  }

  assert.ok(edge.includes("handleDutyReportWrite(req, body, writeDependencies)"));
  assert.ok(edge.includes("async function writeAppDataGateway(req: Request, body: any)"));
  assert.ok(edge.includes("handleAppDataGatewayWrite(req, body, {"));
});

test("beneficiary permission updates reject PIN material and use the dedicated rate-limited reset path", () => {
  const edge = fs.readFileSync(
    path.join(repoRoot, "supabase", "functions", "student-affairs", "index.ts"),
    "utf8",
  );

  const updateStart = edge.indexOf('if (body?.action === "admin_update_beneficiary"');
  const updateEnd = edge.indexOf('\n  if (body?.action ===', updateStart + 1);
  assert.ok(updateStart >= 0 && updateEnd > updateStart, "could not isolate beneficiary update handler");
  const updateHandler = edge.slice(updateStart, updateEnd);

  assert.ok(updateHandler.includes(
    "if (!isDelete && (body.pin_hash !== undefined || body.pin_salt !== undefined))",
  ));
  assert.ok(!updateHandler.includes("pinHash = body.pin_hash"));
  assert.ok(!updateHandler.includes("pinSalt = body.pin_salt"));

  const rotateStart = edge.indexOf('if (body?.action === "admin_rotate_beneficiary_pin")');
  const rotateEnd = edge.indexOf('\n  if (body?.action ===', rotateStart + 1);
  assert.ok(rotateStart >= 0 && rotateEnd > rotateStart, "could not isolate beneficiary PIN reset handler");
  const rotateHandler = edge.slice(rotateStart, rotateEnd);

  assert.ok(rotateHandler.includes("rateLimit(req)"));
  assert.ok(rotateHandler.includes("isAppPinAlreadyAssigned(newPin)"));
  assert.ok(rotateHandler.includes("pbkdf2("));
  assert.ok(rotateHandler.includes("admin_manage_beneficiary_academic_guarded"));
  assert.ok(rotateHandler.includes("sessions_revoked: true"));
});

test("Student Affairs server errors do not return raw database messages to the browser", () => {
  const source = fs.readFileSync(
    path.join(repoRoot, "supabase", "functions", "student-affairs", "index.ts"),
    "utf8",
  );

  assert.doesNotMatch(
    source,
    /return reply\(500,\s*\{\s*error:\s*error instanceof Error\s*\?\s*error\.message/,
  );
  assert.doesNotMatch(
    source,
    /return reply\(500,\s*\{\s*error:\s*loadErrors\[0\]\.message/,
  );
  assert.match(source, /تعذر تحميل سجل مراقبة الأداء\. حاول مرة أخرى/);
  assert.match(source, /تعذر قراءة السجلات\. حاول مرة أخرى/);
  assert.match(source, /تعذر قراءة بعض السجلات للفترة المحددة/);
});

test("Edge Function diagnostics never log raw database error objects or messages", () => {
  const functionNames = [
    "student-affairs",
    "timetable-management",
    "morning-assembly-lateness",
    "send-teacher-lesson-notifications",
    "exam-control",
  ];

  for (const functionName of functionNames) {
    const source = fs.readFileSync(
      path.join(repoRoot, "supabase", "functions", functionName, "index.ts"),
      "utf8",
    );
    assert.match(source, /function safeErrorCode\(error: unknown\)/);
    assert.doesNotMatch(
      source,
      /console\.(?:error|warn)\([^;\n]*,\s*(?:error|e|activityError|detail|message|lookupError|cancelError|verifyError|missingUpdateError|ownershipUpdateError|markSentError|pruneError|retryUpdateError)(?:\?\.message|\.message|\s+instanceof Error|\s*\)|\b)/,
      functionName + " must not log raw error contents",
    );
  }
});

 
test("timetable Edge responses expose only reviewed validation errors", () => {
  const timetable = fs.readFileSync(
    path.join(repoRoot, "supabase", "functions", "timetable-management", "index.ts"),
    "utf8",
  );
  const studentAffairs = fs.readFileSync(
    path.join(repoRoot, "supabase", "functions", "student-affairs", "index.ts"),
    "utf8",
  );
  const safety = fs.readFileSync(
    path.join(repoRoot, "supabase", "functions", "_shared", "timetable_error_safety.ts"),
    "utf8",
  );

  assert.match(timetable, /safeTimetableImportError\(error\)/);
  assert.match(timetable, /safeTimetableDayErrorMessage\(error\)/);
  assert.match(timetable, /safeClassVacancyAssignmentError\(error\)/);
  assert.doesNotMatch(timetable, /return reply\(500,\s*\{\s*error:\s*.*\+\s*detail/);
  assert.doesNotMatch(timetable, /return reply\(\s*status\s*,\s*\{\s*error:\s*message\s*\}\)/);
  assert.match(timetable, /تعذر تحميل حالة تفعيل الجداول للمعلمين حالياً/);
  assert.match(timetable, /تعذر حفظ وضع عرض الجداول حالياً/);
  assert.match(timetable, /تعذر تحميل بيانات الاحتياط حالياً/);

  assert.match(studentAffairs, /safeTimetableDayErrorMessage\(error\)/);
  assert.match(studentAffairs, /safeTimetableImportError\(error\)/);
  assert.doesNotMatch(studentAffairs, /message\.includes\("تعارض"\)[\s\S]{0,180}return reply\(409,\s*\{\s*error:\s*message\s*\}\)/);
  assert.match(studentAffairs, /تعذر تحميل بيانات الاحتياط حالياً/);

  assert.match(safety, /safeTimetableDayErrorMessage/);
  assert.match(safety, /safeTimetableImportError/);
  assert.match(safety, /safeClassVacancyAssignmentError/);
});

test("dynamic school class and behavior labels are escaped before HTML rendering", () => {
  const source = fs.readFileSync(path.join(repoRoot, "index.html"), "utf8");

  const behaviorStart = source.indexOf("function loadSessionBehavior()");
  const behaviorEnd = source.indexOf("\nfunction setStudentBehaviorType(", behaviorStart);
  assert.ok(behaviorStart >= 0 && behaviorEnd > behaviorStart, "could not isolate behavior session renderer");
  const behaviorRenderer = source.slice(behaviorStart, behaviorEnd);
  assert.match(behaviorRenderer, /const safeToday = escapeHtml\(today\)/);
  assert.match(behaviorRenderer, /const safePeriod = escapeHtml\(period\)/);

  const dutyStart = source.indexOf("function selectDutyPeriod(period)");
  const dutyEnd = source.indexOf("function updateDutySelectionCount()", dutyStart);
  assert.ok(dutyStart >= 0 && dutyEnd > dutyStart, "could not isolate duty class renderer");
  const dutyRenderer = source.slice(dutyStart, dutyEnd);
  assert.match(dutyRenderer, /escapeHtml\(periodNamesMap\[period\]/);
  assert.equal((dutyRenderer.match(/const classLabel = escapeHtml\(formatClassName\(cn\)\)/g) || []).length, 2);
  assert.equal((dutyRenderer.match(/\$\{classLabel\}/g) || []).length, 3);
  assert.doesNotMatch(dutyRenderer, /\$\{formatClassName\(cn\)\}/);

  const urgentStart = source.indexOf("function toggleUrgentCategory(type)");
  const urgentEnd = source.indexOf("\nfunction printUrgentCategoryReport(type)", urgentStart);
  assert.ok(urgentStart >= 0 && urgentEnd > urgentStart, "could not isolate urgent category renderer");
  const urgentRenderer = source.slice(urgentStart, urgentEnd);
  assert.match(urgentRenderer, /!\[\x27absent\x27, \x27escape\x27, \x27outside\x27, \x27late\x27\]\.includes\(type\)/);
  assert.match(urgentRenderer, /Object\.prototype\.hasOwnProperty\.call\(config, type\)/);

  const classFilterStart = source.indexOf("function populateBehaviorReportClassSelect()");
  const classFilterEnd = source.indexOf("\nfunction resetBehaviorReportFilters()", classFilterStart);
  assert.ok(classFilterStart >= 0 && classFilterEnd > classFilterStart, "could not isolate behavior report class filter");
  const classFilter = source.slice(classFilterStart, classFilterEnd);
  assert.match(classFilter, /صف \$\{escapeHtml\(formatClassName\(x\)\)\}/);
  assert.doesNotMatch(classFilter, /صف \$\{formatClassName\(x\)\}/);

  const promptStart = source.indexOf("function showPrompt(message, options = {})");
  const promptEnd = source.indexOf("// Branch previews must route every Edge Function", promptStart);
  assert.ok(promptStart >= 0 && promptEnd > promptStart, "could not isolate prompt renderer");
  const promptRenderer = source.slice(promptStart, promptEnd);
  assert.match(promptRenderer, /const allowedInputTypes = new Set\(/);
  assert.match(promptRenderer, /const allowedInputModes = new Set\(/);
  assert.match(promptRenderer, /type="\$\{inputType\}"/);
  assert.match(promptRenderer, /inputmode="\$\{inputMode\}"/);
  assert.doesNotMatch(promptRenderer, /\$\{options\.inputType/);
  assert.doesNotMatch(promptRenderer, /\$\{options\.inputMode/);

  const toastStart = source.indexOf("function showToast(message, type = 'success')");
  const toastEnd = source.indexOf("function dismissToast(", toastStart);
  assert.ok(toastStart >= 0 && toastEnd > toastStart, "could not isolate toast renderer");
  const toastRenderer = source.slice(toastStart, toastEnd);
  assert.match(toastRenderer, /const toastType = Object\.prototype\.hasOwnProperty\.call\(bg, type\) \? type : 'success'/);
  assert.match(toastRenderer, /\$\{bg\[toastType\]\}/);
  assert.match(toastRenderer, /\$\{ic\[toastType\]\}/);
  assert.doesNotMatch(toastRenderer, /\$\{bg\[type\]|\$\{ic\[type\]/);

  const dutyTodayStart = source.indexOf("function renderDutyTodayRecords()");
  const dutyTodayEnd = source.indexOf("function initDutyAdminPanel()", dutyTodayStart);
  assert.ok(dutyTodayStart >= 0 && dutyTodayEnd > dutyTodayStart, "could not isolate duty today renderer");
  const dutyToday = source.slice(dutyTodayStart, dutyTodayEnd);
  assert.match(dutyToday, /ح\$\{escapeHtml\(String\(r\.period \?\? \x27—\x27\)\)\}/);

  const subjectDutyStart = source.indexOf("function renderSubjectDutyDays()");
  const subjectDutyEnd = source.indexOf("\nasync function addNewCustomCategory()", subjectDutyStart);
  assert.ok(subjectDutyStart >= 0 && subjectDutyEnd > subjectDutyStart, "could not isolate category duty renderer");
  const subjectDutyRenderer = source.slice(subjectDutyStart, subjectDutyEnd);
  assert.doesNotMatch(subjectDutyRenderer, /onclick=/);
  assert.match(subjectDutyRenderer, /data-delete-category/);
  assert.match(subjectDutyRenderer, /button\.addEventListener\('click',[\s\S]*?deleteCustomCategory\(category\)/);

  const dutyReviewStart = source.indexOf("function renderDutyAdminReview()");
  const dutyReviewEnd = source.indexOf("async function updateDutyRecordStatus(", dutyReviewStart);
  assert.ok(dutyReviewStart >= 0 && dutyReviewEnd > dutyReviewStart, "could not isolate duty review renderer");
  const dutyReview = source.slice(dutyReviewStart, dutyReviewEnd);
  assert.match(dutyReview, /ح\$\{escapeHtml\(String\(r\.period \?\? \x27—\x27\)\)\}/);
});
