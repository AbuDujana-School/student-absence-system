import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const reportUi = await readFile(new URL("../admin-duty-teacher-lateness-report.js", import.meta.url), "utf8");
const adapters = await readFile(new URL("../admin-report-center-adapters.js", import.meta.url), "utf8");
const timetable = await readFile(new URL("../supabase/functions/timetable-management/index.ts", import.meta.url), "utf8");
const auth = await readFile(new URL("../supabase/functions/timetable-management/session_auth.ts", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20261129195000_duty_teacher_lateness_ledger.sql", import.meta.url), "utf8");

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, "missing section: " + start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, "missing section boundary: " + end);
  return source.slice(from, to);
}

test("the new independent report permission is editable and appears only in the existing admin report center", () => {
  assert.match(html, /id="perm_p_reportDutyTeacherLateness"/);
  assert.match(html, /const REPORT_PERMISSION_KEYS = \[[^\]]*reportDutyTeacherLateness/);
  assert.match(html, /nextPermissions\.reportDutyTeacherLateness\s*=\s*document\.getElementById\('perm_p_reportDutyTeacherLateness'\)/);
  assert.match(adapters, /key:'dutyTeacherLateness'/);
  assert.match(adapters, /key:'reportDutyTeacherLateness'/);
  assert.match(html, /window\.DutyTeacherLatenessReport\.render/);
});

test("the duty submit flow records only selected no-teacher reports and never rewrites attendance or behavior", () => {
  const submit = section(html, "async function submitDutyReport()", "function openWhatsAppSafely");
  assert.match(submit, /classNames:selectedClasses,expected,requestId/);
  assert.match(submit, /action:\s*'timetable_duty_report_replace_v1'/);
  assert.match(submit, /classNames:\s*selectedClasses/);
  assert.doesNotMatch(submit, /queueCloudDelete\(|saveSystemDataToCloud\(/);
  assert.doesNotMatch(submit, /from\(['"]attendance['"]\)\.update/);
  assert.doesNotMatch(submit, /from\(['"]behaviors['"]\)\.update/);
  assert.match(timetable, /upsert\(payload, \{ onConflict: "late_date,period,teacher_name", ignoreDuplicates: true \}\)/);
});

test("recording is limited to the authenticated on-duty teacher and today's live period", () => {
  const route = section(timetable, 'if (action === "timetable_duty_teacher_lateness_record")', 'if (action === "timetable_duty_teacher_lateness_report")');
  assert.match(route, /principal\.type !== "admin"[\s\S]*canReadDutyReportContext/);
  assert.match(route, /date !== today \|\| weekday !== todayWeekday/);
  assert.match(route, /timetable_weekly_versions/);
  assert.match(route, /buildDutyReportContext/);
  assert.match(route, /buildDutyTeacherLatenessEvents/);
  assert.match(auth, /timetable_duty_teacher_lateness_record/);
  assert.match(auth, /hasDutyTeacherLatenessReportPermissionGrant/);
});

test("the report API enforces the current semester and reports date, period, teacher, class and subject", () => {
  const route = section(timetable, 'if (action === "timetable_duty_teacher_lateness_report")', 'if (action === "timetable_substitution_archive_access")');
  const termReader = section(timetable, "async function readDutyTeacherLatenessTerms()", "function dutyTeacherLatenessTermForDate");
  assert.match(termReader, /competition_term_calendar/);
  assert.match(route, /readDutyTeacherLatenessTerms\(\)/);
  assert.match(route, /dateFrom < currentTerm\.start/);
  assert.match(route, /dateTo > today/);
  assert.match(route, /read_current_duty_observations_v1/);
  assert.match(reportUi, /طباعة تقرير المدرسة PDF/);
  assert.match(reportUi, /طباعة القسم PDF/);
  assert.match(reportUi, /طباعة المعلم المحدد PDF/);
});

test("the database ledger is append-only from application clients and deduplicates one teacher per date and period", () => {
  assert.match(migration, /unique \(late_date, period, teacher_name\)/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /revoke all on table public\.duty_teacher_lateness_ledger from anon, authenticated/);
  assert.match(migration, /grant all on table public\.duty_teacher_lateness_ledger to service_role/);
  assert.match(migration, /Independent from attendance, behavior, and existing duty_reports/);
  assert.doesNotMatch(migration, /references public\.(teachers|students|attendance|behaviors)/);
});

test("PDF output identifies the report as a duty observation rather than a confirmed attendance absence", () => {
  assert.match(reportUi, /لا يُعد وحده قراراً نهائياً بإثبات الغياب/);
  assert.match(reportUi, /window\.print\(\)/);
  assert.match(reportUi, /dateLabel\(event\.late_date\)/);
});

test("duty lateness PDF orders multiple class names with the shared school class comparator", () => {
  assert.match(reportUi, /root\.sortClassesList\(event\.class_names \|\| \[\]\)/);
});
