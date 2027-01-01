import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const academicHtml = readFileSync(new URL("../academic-performance/academic-performance.html", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
const academicEdge = readFileSync(new URL("../supabase/functions/academic-performance/index.ts", import.meta.url), "utf8");
const academicScopePolicy = readFileSync(new URL("../supabase/functions/student-affairs/beneficiary_academic_scope_policy.ts", import.meta.url), "utf8");
const academicScopePolicyTest = readFileSync(new URL("../supabase/functions/student-affairs/beneficiary_academic_scope_policy_test.ts", import.meta.url), "utf8");
const academicScopeEditor = readFileSync(new URL("../academic-performance/beneficiary-scope.js", import.meta.url), "utf8");
const academicScopeExpandedMigration = readFileSync(new URL("../supabase/migrations/20261224050000_academic_performance_explicit_read_scopes.sql", import.meta.url), "utf8");
const integration = readFileSync(new URL("../exam-control-integration.js", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20261129180000_admin_beneficiary_management.sql", import.meta.url), "utf8");
const academicScopeGuardMigration = readFileSync(new URL("../supabase/migrations/20261224030000_admin_beneficiary_scope_atomic_guard.sql", import.meta.url), "utf8");
const academicPermissionMigration = readFileSync(new URL("../supabase/migrations/20261231090000_academic_permissions_subject_certificates.sql", import.meta.url), "utf8");

function functionBody(source, marker, endMarker) {
  const start = source.indexOf(marker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `Missing function boundaries: ${marker}`);
  return source.slice(start, end);
}

test("a teacher carrying the Additional Admin marker cannot be treated as a full administrator",()=>{
 const helper=edge.slice(edge.indexOf("function hasFullAdministrativeAccess"),edge.indexOf("async function readAuthorizedAppSession",edge.indexOf("function hasFullAdministrativeAccess")));
 assert.match(helper,/value\\?\\.permissions\\?\\.additionalAdmin !== true/);
 assert.match(edge,/principal\\.permissions\\?\\.additionalAdmin !== true/);
});

test("teacher permission changes are committed by the authorized server before closing the editor", () => {
  const body = functionBody(html, "async function saveTeacherPermissions()", "/* ============ Custom Users ============ */");
  assert.match(body, /appAuthRequest\(\{[\s\S]*action:\s*['"]admin_update_beneficiary['"]/);
  assert.ok(body.indexOf("await appAuthRequest") < body.indexOf("closePermissionsModal()"));
  assert.match(body, /catch\(e\)[\s\S]*فشل حفظ الصلاحيات/);
  assert.doesNotMatch(body, /saveSystemDataToCloud\(\)/);
});

test("final-exam viewing and control grants are first-class teacher permissions", () => {
  const opener = functionBody(html, "function openPermissionsModal(idx)", "function closePermissionsModal()");
  const save = functionBody(html, "async function saveTeacherPermissions()", "/* ============ Custom Users ============ */");
  assert.match(html, /id="perm_p_examFinalView"/);
  assert.match(html, /id="perm_p_examFinalControl"/);
  assert.match(opener, /readEditableTeacherPermission\(p, 'examFinalView', false\)/);
  assert.match(opener, /readEditableTeacherPermission\(p, 'examFinalControl', false\)/);
  assert.match(opener, /p\.additionalAdmin === true && p\.additionalAdminOverrides/);
  assert.match(opener, /p\.additionalAdmin === true && Object\.prototype\.hasOwnProperty\.call\(examPermissionOverrides, 'examFinalControl'\)/);
  assert.match(opener, /examControlLoadLegacyTeacherPermissions/);
  assert.match(opener, /examViewInput\.dataset\.examLegacyLoaded\s*=\s*examViewExplicit/);
  assert.match(opener, /examControlInput\.dataset\.examLegacyLoaded\s*=\s*examControlExplicit/);
  assert.match(save, /تعذر تحميل الصلاحية السابقة للكنترول/);
  assert.match(save, /examViewInput\.dataset\.examNeedsLegacy/);
  assert.match(save, /examControlInput\.dataset\.examLegacyLoaded/);
  assert.match(save, /examFinalView:\s*nextPermissions\.examFinalView/);
  assert.match(save, /examFinalControl:\s*nextPermissions\.examFinalControl/);
  assert.match(save, /nextPermissions\.examFinalView\s*=\s*document\.getElementById\('perm_p_examFinalView'\)\.checked\s*\|\|\s*nextPermissions\.examFinalControl/);
  assert.match(save, /nextPermissions\.examFinalControl\s*=\s*examControlInput\.checked/);
  assert.match(save, /examFinalView:\s*nextPermissions\.examFinalView/);
  assert.match(save, /examFinalControl:\s*nextPermissions\.examFinalControl/);
  assert.match(opener, /window\.examControlLoadLegacyTeacherPermissions\?\.\(\)/);
  assert.match(integration, /window\.examControlLoadLegacyTeacherPermissions\s*=\s*syncLegacyTeacherExamPermissions/);
  assert.match(integration, /currentName !== name[\s\S]*?syncLegacyTeacherExamPermissions/);
  assert.match(edge, /permissions\s*=\s*body\.permissions\s+as Record<string, unknown>/);
});

test("administrator PIN reset is server-generated and applied locally only after uniqueness and session revocation are confirmed", () => {
  const body = functionBody(html, "async function showTeacherPin(idx)", "async function deleteTeacher(idx)");
  assert.match(body, /action: 'admin_rotate_beneficiary_pin'/);
  assert.match(body, /new_pin: pin/);
  assert.doesNotMatch(body, /createPinRecord\(pin\)|pin_hash:|pin_salt:/);
  assert.match(body, /result\?\.ok !== true/);
  assert.match(body, /!result\.pin\?\.hash \|\| !result\.pin\?\.salt/);
  assert.match(body, /result\.sessions_revoked !== true/);
  assert.ok(body.indexOf("await appAuthRequest") < body.indexOf("t.pin_hash = result.pin.hash"));
  assert.ok(body.indexOf("await appAuthRequest") < body.indexOf("showPinModal(t.name, pin)"));
  assert.match(body, /catch\(e\)[\s\S]*لم يتم اعتماد الرمز/);

  const route = edge.slice(
    edge.indexOf('if (body?.action === "admin_rotate_beneficiary_pin")'),
    edge.indexOf('if (body?.action === "admin_update_beneficiary"', edge.indexOf('if (body?.action === "admin_rotate_beneficiary_pin")'))
  );
  assert.match(route, /readAuthorizedAppSession/);
  assert.match(route, /isAppPinAlreadyAssigned\(newPin\)/);
  assert.match(route, /admin_manage_beneficiary_academic_guarded/);
  assert.match(route, /sessions_revoked: true/);
  assert.match(route, /p_permissions: targetPermissions/);
});

test("new beneficiary PINs use cryptographic randomness with unbiased 4-digit range sampling", () => {
  const generator = functionBody(html, "async function generateUniquePin()", "function logoutUser()");
  assert.match(generator, /crypto\.getRandomValues\(sample\)/);
  assert.match(generator, /Math\.floor\(0x100000000 \/ range\) \* range/);
  assert.match(generator, /if \(sample\[0\] >= limit\) continue/);
  assert.match(generator, /1000 \+ \(sample\[0\] % range\)/);
  assert.doesNotMatch(generator, /Math\.random/);
  assert.match(generator, /isPinTaken\(pin\)/);
});

test("beneficiary deletion is server-first and never queues a local-only tombstone", () => {
  const body = functionBody(html, "async function deleteTeacher(idx)", "function openPermissionsModal(idx)");
  assert.ok(body.indexOf("await appAuthRequest") < body.indexOf("db.teachers.splice"));
  assert.match(body, /action:\s*['"]admin_delete_beneficiary['"]/);
  assert.doesNotMatch(body, /queueCloudDelete/);
  assert.match(body, /catch\(e\)[\s\S]*لم تتغير القائمة المحلية/);
});

test("custom beneficiary permissions and deletion also require server confirmation", () => {
  const toggle = functionBody(html, "async function toggleCustomMorningAssemblyPermission(idx)", "async function deleteCustomUser(idx)");
  assert.match(toggle, /admin_update_beneficiary/);
  assert.ok(toggle.indexOf("await appAuthRequest") < toggle.indexOf("user.permissions = nextPermissions"));
  const remove = functionBody(html, "async function deleteCustomUser(idx)", "/* ============ Admin PIN & reset ============ */");
  assert.match(remove, /admin_delete_beneficiary/);
  assert.ok(remove.indexOf("await appAuthRequest") < remove.indexOf("db.customUsers.splice"));
  assert.doesNotMatch(remove, /queueCloudDelete/);
});

test("Edge Function requires a verified administrator session and calls the restricted RPC", () => {
  const start = edge.indexOf('body?.action === "admin_update_beneficiary"');
  const end = edge.indexOf('body?.action === "app_session"', start);
  assert.ok(start >= 0 && end > start);
  const handler = edge.slice(start, end);
  assert.match(handler, /readAuthorizedAppSession/);
  assert.match(handler, /canManageBeneficiaries/);
  assert.match(handler, /db\.rpc\("admin_manage_beneficiary_academic_guarded"/);
  assert.match(handler, /لا يمكن حذف الحساب المستخدم حالياً/);
});

test("database mutation is service-role-only and leaves historical school records untouched", () => {
  assert.match(migration, /security definer/i);
  assert.match(migration, /revoke all on function[\s\S]*from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function[\s\S]*to service_role/i);
  assert.match(migration, /delete from public\.student_affairs_credentials/);
  assert.match(migration, /delete from public\.teachers/);
  assert.doesNotMatch(migration, /delete from public\.(attendance|behaviors|duty_reports|students|classes)/i);
});

test("teacher management controls use delegated click handling after dynamic list rendering", () => {
  const renderer = functionBody(html, "function renderTeachersList()", "function filterTeachers()");
  const binder = functionBody(html, "function bindTeacherManagementActions(container)", "function renderTeachersList()");
  assert.match(renderer, /bindTeacherManagementActions\(c\)/);
  assert.match(renderer, /data-teacher-action="permissions"/);
  assert.match(renderer, /data-teacher-action="pin"/);
  assert.match(renderer, /data-teacher-action="delete"/);
  assert.doesNotMatch(renderer, /onclick="(?:openPermissionsModal|showTeacherPin|deleteTeacher)/);
  assert.match(binder, /container\.addEventListener\(['"]click['"]/);
  assert.match(binder, /openPermissionsModal\(idx\)/);
  assert.match(binder, /await showTeacherPin\(idx\)/);
  assert.match(binder, /await deleteTeacher\(idx\)/);
});

test("every permission field read by the teacher editor exists in its modal", () => {
  const opener = functionBody(html, "function openPermissionsModal(idx)", "function closePermissionsModal()");
  const save = functionBody(html, "async function saveTeacherPermissions()", "/* ============ Custom Users ============ */");
  const referencedIds = [...new Set([...opener, ...save].flatMap(source =>
    [...source.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(match => match[1])
  ))];
  for (const id of referencedIds) {
    assert.ok(html.includes(`id="${id}"`), `Missing teacher permission control: ${id}`);
  }
});


test("beneficiary action dialogs are promoted above the admin panel", () => {
  const helper = functionBody(html, "function promoteModalToTop(modal)", "function showConfirm(message, options = {})");
  assert.ok(helper.includes("document.body.appendChild(modal)"));
  assert.ok(helper.includes("modal.style.zIndex = '2147483647'"));
  const permissions = functionBody(html, "function openPermissionsModal(idx)", "function closePermissionsModal()");
  assert.ok(permissions.includes("promoteModalToTop(modal)"));
  const pin = functionBody(html, "function showPinModal(name, pin)", "function showBulkPinModal(created, skipped)");
  assert.ok(pin.includes("promoteModalToTop(m)"));
  const confirm = functionBody(html, "function showConfirm(message, options = {})", "function showPrompt(message, options = {})");
  assert.ok(confirm.includes("modal.style.zIndex = '2147483647'"));
});


test("retired local teacher editors stay removed while the active server-first management controls remain", () => {
  assert.doesNotMatch(html, /async function editTeacherName\(idx\)/);
  assert.doesNotMatch(html, /async function editTeacherPin\(idx\)/);
  const renderer = functionBody(html, "function renderTeachersList()", "function filterTeachers()");
  const binder = functionBody(html, "function bindTeacherManagementActions(container)", "function renderTeachersList()");
  assert.match(renderer, /data-teacher-action="permissions"/);
  assert.match(renderer, /data-teacher-action="pin"/);
  assert.match(renderer, /data-teacher-action="delete"/);
  assert.match(binder, /await showTeacherPin\(idx\)/);
  assert.match(binder, /await deleteTeacher\(idx\)/);
});

test("only the General System Admin may grant or change academic-performance scope through beneficiary APIs", () => {
  const createStart = edge.indexOf('body?.action === "admin_create_beneficiary"');
  const updateStart = edge.indexOf('body?.action === "admin_update_beneficiary"');
  const sessionStart = edge.indexOf('body?.action === "app_session"', updateStart);
  assert.ok(createStart >= 0 && updateStart > createStart && sessionStart > updateStart);
  const createHandler = edge.slice(createStart, updateStart);
  const updateHandler = edge.slice(updateStart, sessionStart);
  assert.match(createHandler, /canMutateBeneficiaryAcademicScope\([\s\S]*"create"[\s\S]*permissions[\s\S]*\)\s*\)/);
  assert.match(updateHandler, /if \(!isGeneralAdminPrincipal\(principal\)\) \{[\s\S]*canMutateBeneficiaryAcademicScope\([\s\S]*target\.permissions[\s\S]*permissions/);
  assert.match(updateHandler, /db\.rpc\("admin_manage_beneficiary_academic_guarded"/);
  assert.match(updateHandler, /p_allow_academic_scope_change:\s*isGeneralAdminPrincipal\(principal\)/);
  assert.match(updateHandler, /if \(principal\.type === "admin" && principal\.adminScope === "additional"\)/);
  assert.match(academicScopeGuardMigration, /select[\s\S]*from public\.teachers[\s\S]*for update/i);
  assert.match(academicScopeGuardMigration, /academicPerformanceScope/);
  assert.match(academicScopeGuardMigration, /p_action in \('update', 'delete'\)/);
  assert.match(academicScopeGuardMigration, /p_action = 'delete'[\s\S]*academicPerformance/);
  assert.match(updateHandler, /academicGrantDenied[\s\S]*حذف حساب يحمل تفويض التحصيل الدراسي/);
  assert.match(academicScopeGuardMigration, /grant execute on function public\.admin_manage_beneficiary_academic_guarded/);
  assert.match(edge, /function hasFullAdministrativeAccess\([\s\S]*value\?\.type === "teacher" && value\.permissions\?\.admin === true/);
  assert.match(createHandler, /منح صلاحية التحصيل الدراسي ونطاق الاطلاع مخصص لمدير النظام العام/);
  assert.match(updateHandler, /منح صلاحية التحصيل الدراسي ونطاق الاطلاع مخصص لمدير النظام العام/);
  assert.match(academicScopePolicy, /additionalAdminOverrides/);
  assert.match(academicScopePolicy, /academicPerformanceScope/);
});

test("General Admin can assign subject-wide and exact manual academic scopes from Beneficiary Permissions", () => {
  assert.match(html, /option value="subject_wide"/);
  assert.match(html, /window\.renderAcademicBeneficiaryScopeEditor\?\.\(p,t\.name\)/);
  assert.match(html, /getAcademicBeneficiaryExtraScopes/);
  assert.match(html, /academicPerformanceExtraScopes/);
  assert.match(academicScopeEditor, /action: "scope_options"/);
  assert.match(academicScopeEditor, /data-academic-pair/);
  assert.match(academicScopeEditor, /academicPerformanceExtraScopes/);
  assert.match(academicScopeEditor, /credentials: "omit"/);
  assert.match(academicEdge, /if\(body\.action==="scope_options"\)[\s\S]*!principal\.isGeneralAdmin/);
  assert.match(academicScopeExpandedMigration, /academic_performance_get_teacher_read_scope/);
  assert.match(academicScopeExpandedMigration, /v_mode = 'subject_wide'/);
  assert.match(academicScopeExpandedMigration, /academicPerformanceExtraScopes/);
  assert.match(academicScopeExpandedMigration, /is distinct from \(p_permissions -> 'academicPerformanceExtraScopes'\)/);
});

test("non-General-Admin beneficiary edits preserve manual academic scopes and reject nested changes", () => {
  assert.match(academicScopePolicy, /JSON\.stringify\(left\.value\) === JSON\.stringify\(right\.value\)/);
  assert.match(academicScopePolicy, /academicPerformanceExtraScopes/);
  assert.match(academicScopePolicyTest, /cannot add, remove or rewrite manual academic class-subject scopes/);
  assert.match(academicScopePolicyTest, /nested additional-admin overrides cannot mutate or create academic scope/);
});

test("academic command center iframe is discarded when the app logs out", () => {
  const logout = functionBody(html, "function _performLogout()", "function openChangePinModal()");
  assert.match(logout, /sec-academic-control[\s\S]*classList\.add\('hidden'\)/);
  assert.match(logout, /tab-academic-control[\s\S]*classList\.add\('hidden'\)/);
  assert.match(logout, /academicControlFrame[\s\S]*src = 'about:blank'/);
  assert.match(logout, /delete academicControlFrame\.dataset\.loaded/);
  assert.match(logout, /adminContentSection[\s\S]*classList\.add\('hidden'\)/);
});

test("beneficiary UI assigns the first teacher with one click from the existing specialty and transfers the designation",()=>{
 const opener=functionBody(html,"function openPermissionsModal(idx)","function closePermissionsModal()");
 const save=functionBody(html,"async function saveTeacherPermissions()","/* ============ Custom Users ============ */");
 assert.match(html,/id="perm_p_academicPerformanceFirstTeacher"/);
 assert.match(html,/id="perm_p_academicPerformanceSchoolwide"/);
 assert.match(opener,/academicPerformanceFirstTeacher/);
 assert.match(opener,/getAcademicBeneficiaryDepartmentInfo/);
 assert.match(opener,/academicTeacherCategory/);
 assert.match(opener,/academicSchoolwideInput.checked/);
 assert.match(opener,/academicFirstTeacherInput\.disabled=!isGeneralAdminUser\(activeUser\)\|\|\(!eligible&&!academicFirstTeacherInput\.checked\)/);
 assert.match(opener,/academicSchoolwideInput\.disabled=!isGeneralAdminUser\(activeUser\)/);
 assert.doesNotMatch(opener,/academicFirstTeacherInput\.disabled=[^;]*!academicPerformanceInput\.checked/);
 assert.doesNotMatch(opener,/academicSchoolwideInput\.disabled=[^;]*!academicPerformanceInput\.checked/);
 assert.match(save,/academicPerformanceFirstTeacher/);
 assert.match(save,/academicPerformanceSchoolwide/);
 assert.match(save,/for \(const other of db\.teachers \|\| \[\]\)/);
 assert.match(save,/previousOverrides\?\.academicPerformanceFirstTeacher !== true/);
 assert.match(save,/other\.permissions = demoted/);
 assert.ok(save.indexOf("await appAuthRequest") < save.indexOf("other.permissions = demoted"));
 assert.match(edge,/requestedFirstTeacher/);
 assert.match(edge,/requestedAcademicEntry/);
 assert.match(edge,/academicPerformanceScope === "school_read"/);
 assert.match(edge,/academic_performance_get_department_subject_names/);
 assert.match(academicPermissionMigration,/teachers_academic_first_teacher_specialty_guard/);
 assert.match(academicPermissionMigration,/teachers_one_academic_first_teacher_per_specialty_uidx/);
 assert.match(academicPermissionMigration,/v_old_permissions.*academicPerformanceFirstTeacher/s);
 assert.doesNotMatch(academicScopeEditor,/data-leader-subjects/);
 assert.match(academicScopeEditor,/<details/);
});
test("technical, support and administration specialties cannot be designated as first teacher",()=>{
 // Match the literal regex delimiters and grouping characters in the deployed sources.
 assert.match(html,/const reserved=\/\(فني\|الدعم\|إدار\|ادار\|خدمات\|شؤون\)\//);
 assert.match(edge,/\/\(فني\|الدعم\|إدار\|ادار\|خدمات\|شؤون\)\//);
 assert.ok(academicPermissionMigration.includes(String.raw`regexp_replace(lower(v_category),'\s+','','g') ~ '(فني|الدعم|إدار|ادار|خدمات|شؤون)'`));
 assert.match(academicPermissionMigration,/ACADEMIC_FIRST_TEACHER_CATEGORY_NOT_ELIGIBLE/);
 assert.match(academicPermissionMigration,/ACADEMIC_FIRST_TEACHER_NO_TIMETABLE_SUBJECT/);
});
test("academic reports, topper reading, topper printing, subject certificates and admin records are distinct grants",()=>{
 const opener=functionBody(html,"function openPermissionsModal(idx)","function closePermissionsModal()");
 const save=functionBody(html,"async function saveTeacherPermissions()","/* ============ Custom Users ============ */");
 for(const id of [
  "perm_p_academicPerformanceReportsPrint","perm_p_academicPerformanceGradeToppers",
  "perm_p_academicPerformanceGradeToppersPrint","perm_p_academicPerformanceSubjectCertificates",
  "perm_p_adminRecords"
 ])assert.ok(html.includes('id="'+id+'"'),"missing independent grant "+id);
 assert.match(save,/academicPerformanceGradeToppersPrint/);
 assert.match(save,/academicPerformanceSubjectCertificates/);
 assert.match(opener,/topperViewInput\.disabled=!isGeneralAdminUser\(activeUser\)\|\|!academicPerformanceInput\.checked\|\|!academicSchoolwideInput\.checked/);
 assert.match(opener,/topperPrintInput\.disabled=!isGeneralAdminUser\(activeUser\)\|\|!academicPerformanceInput\.checked\|\|!academicSchoolwideInput\.checked\|\|!topperViewInput\?\.checked/);
 assert.match(html,/syncCustomToppersPrint=\(\)=>\{gradeToppersPrint\.disabled=!entry\.checked\|\|!gradeToppers\.checked/);
 assert.match(html,/data-admin-records/);
 assert.match(academicEdge,/can_print_reports:deriveAcademicOutputCapabilities/);
 assert.match(academicEdge,/can_print_grade_toppers:deriveAcademicOutputCapabilities/);
 assert.match(academicEdge,/if\(studentId!==null&&!outputs\.canPrintGradeToppers\)/);
 assert.match(academicEdge,/can_issue_subject_certificates:deriveAcademicOutputCapabilities/);
 const academicNavigation=readFileSync(new URL("../academic-performance/academic-performance.js",import.meta.url),"utf8");
 assert.match(academicNavigation,/href===\"#academicSubjectCertificatePanel\"&&!canSubjectCertificates/);
 assert.match(academicPermissionMigration,/academic_assessment_get_subject_merits/);
 const departmentSubjectsFunction=academicPermissionMigration.slice(
  academicPermissionMigration.indexOf("create or replace function public.academic_performance_get_department_subject_names"),
  academicPermissionMigration.indexOf("revoke all on function public.academic_performance_get_department_subject_names")
 );
 assert.match(departmentSubjectsFunction,/with active_timetable as materialized/);
 assert.match(departmentSubjectsFunction,/matched_teacher_name/);
 assert.match(departmentSubjectsFunction,/cell\.match_status='matched'/);
 assert.doesNotMatch(departmentSubjectsFunction,/academic_performance_get_teacher_read_scope/);
 assert.match(academicPermissionMigration,/not_approved/);
 assert.match(academicPermissionMigration,/subject_not_ready/);
 assert.match(academicPermissionMigration,/v_certificate_scope:=public\.academic_performance_get_teacher_read_scope/);
 assert.match(academicPermissionMigration,/p_include_certificate_scope boolean default false/);
 assert.match(academicEdge,/p_include_certificate_scope:action==="bootstrap"\|\|action==="subject_merit_students"/);
 assert.match(academicPermissionMigration,/certificate_class_subjects/);
 assert.match(academicEdge,/certificateClassSubjects:string\[\]/);
 assert.match(academicEdge,/canIssueAcademicSubjectCertificateForPair\(principal,scope,principal\.permissions,className,subjectName,scope\.certificateClassSubjects\)/);
 const subjectUi=readFileSync(new URL("../academic-performance/academic-performance.js",import.meta.url),"utf8");
 assert.match(subjectUi,/data\?\.scope\?\.certificate_class_subjects\)\?data\.scope\.certificate_class_subjects/);
 const meritFunction=academicPermissionMigration.slice(academicPermissionMigration.indexOf("create or replace function public.academic_assessment_get_subject_merits"));
 assert.ok(meritFunction.includes("~ '^-?[0-9]+([.][0-9]+)?$'"),"subject score regex must be complete");
 assert.ok(meritFunction.includes("and nullif(btrim(coalesce(subject.value->>'grade_label','')),'') is not null"));
 assert.ok(meritFunction.includes("order by (subject.value->>'score')::numeric desc,"));
 assert.ok(meritFunction.includes("limit 1;"));
 // The earlier LIMIT belongs to the subject-pair lookup, not the score query.
 const topLabelQuery=functionBody(meritFunction,"select subject.value->>'grade_label' into v_top_label","if nullif(btrim(coalesce(v_top_label");
 assert.match(topLabelQuery,/order by \(subject\.value->>'score'\)::numeric desc,\s*\(student\.value->>'student_id'\)::bigint\s+limit 1;/);
 assert.ok(topLabelQuery.indexOf("order by (subject.value->>'score')::numeric desc,") < topLabelQuery.indexOf("limit 1;"));
 assert.match(meritFunction,/grading_scale_unavailable/);
 assert.equal(academicPermissionMigration.toLowerCase().split("commit;").length-1,1,"migration must contain one final COMMIT");
 assert.doesNotMatch(meritFunction, /\?\s*\n\s*select coalesce/);
});
test("subject merit certificates are sourced from the approved snapshot and revalidated at print",()=>{
 const action=academicEdge.slice(academicEdge.indexOf('if(body.action==="subject_merit_students")'),academicEdge.indexOf('if(body.action==="grade_toppers")',academicEdge.indexOf('if(body.action==="subject_merit_students")')));
 assert.match(action,/canIssueAcademicSubjectCertificateForPair/);
 assert.match(action,/academic_assessment_get_subject_merits/);
 assert.match(action,/normalizeSubjectKey/);
 const ui=readFileSync(new URL("../academic-performance/academic-performance.js",import.meta.url),"utf8");
 assert.match(ui,/String\(merits\.approval_id\|\|""\)!==ctx\.approvalId/);
 assert.match(ui,/لم يعد الطالب ضمن قائمة المستحقين وفق آخر اعتماد رسمي/);
 assert.match(ui,/لتفوقه في مادة/);
 const canvas=functionBody(ui,"function drawCertificateToCanvas(","function formatIsoDateAr(");
 assert.match(canvas,/Omani flag-coloured silk ribbons/);
 assert.match(canvas,/Stylised Omani khanjar/);
 assert.match(canvas,/#B63836/);
 assert.match(canvas,/#FFFDF5/);
 assert.match(canvas,/#0B785B/);
 assert.match(canvas,/strokeRect\(sx\(24\),sy\(24\),sx\(746\),sy\(1074\)\)/);
 assert.match(canvas,/fillRect\(sx\(78\),sy\(572\),sx\(638\),sy\(92\)\)/);
 assert.match(canvas,/#102B40/);
 assert.match(canvas,/#145746/);
 assert.match(canvas,/rgba\(13,107,86,0\.36\)/);
 const topperBatch=ui.slice(ui.indexOf("async function exportTopperCertificatesPDF"),ui.indexOf("async function exportSubjectMeritCertificatesPDF"));
 const subjectBatch=ui.slice(ui.indexOf("async function exportSubjectMeritCertificatesPDF"),ui.indexOf("function renderSubjectCertificate"));
 assert.match(topperBatch,/الشعبة \"\+certificateClassLabel\(detail\.class_name/);
 assert.match(subjectBatch,/الشعبة \"\+certificateClassLabel\(context\.className/);
});

test("academic report PDF, Word and Excel exports enforce the independent print capability",()=>{
 const ui=readFileSync(new URL("../academic-performance/academic-performance.js",import.meta.url),"utf8");
 const print=ui.slice(ui.indexOf("function printAcademicReport()"),ui.indexOf("function academicXmlText(",ui.indexOf("function printAcademicReport()")));
 const word=ui.slice(ui.indexOf("function downloadAcademicWord()"),ui.indexOf("let sheetJsPromise",ui.indexOf("function downloadAcademicWord()")));
 const excel=ui.slice(ui.indexOf("async function downloadAcademicXlsx()"),ui.indexOf("function populatePlanScopeKeys",ui.indexOf("async function downloadAcademicXlsx()")));
 assert.match(print,/can_print_reports/);
 assert.match(word,/can_print_reports/);
 assert.match(excel,/can_print_reports/);
});

test("subject merit batch PDF revalidates the approval and the exact eligible student set",()=>{
 const ui=readFileSync(new URL("../academic-performance/academic-performance.js",import.meta.url),"utf8");
 const batch=ui.slice(ui.indexOf("async function exportSubjectMeritCertificatesPDF()"),ui.indexOf("function renderSubjectCertificate(",ui.indexOf("async function exportSubjectMeritCertificatesPDF()")));
 assert.match(academicHtml,/id="exportSubjectCertificatesPDF"/);
 assert.match(batch,/canIssueSubjectCertificates\(\)/);
 assert.equal((batch.match(/academicRequest\("subject_merit_students"/g)||[]).length,2);
 assert.match(batch,/String\(merits\.approval_id\|\|""\)!==context\.approvalId/);
 assert.match(batch,/finalIds\.length!==displayed\.length/);
 assert.match(batch,/pdf\.save\(filename\)/);
 assert.match(ui,/لتفوقه في مادة /);
});
