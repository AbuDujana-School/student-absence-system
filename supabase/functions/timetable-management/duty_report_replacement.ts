import type { DutyReportClassContext } from "./duty_report_context.ts";

export const DUTY_REPLACE_ACTION = "timetable_duty_report_replace_v1";
export type DutyExpectedRow = { id: string; class_name: string | null; status: string | null };
export function parseDutyReplacement(body: Record<string, unknown>) {
  const requestId = typeof body.requestId === "string" ? body.requestId : "";
  const classes = body.classNames;
  const expected = body.expected;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId) ||
    !Array.isArray(classes) || classes.length > 50 ||
    classes.some(v => typeof v !== "string" || !v.trim() || v !== v.trim() || v.length > 100 || v === "__CLEAN__") ||
    new Set(classes).size !== classes.length || !Array.isArray(expected) || expected.length > 500) return null;
  const rows: DutyExpectedRow[] = [];
  for (const r of expected) {
    if (!r || typeof r !== "object" || Array.isArray(r) ||
      typeof r.id !== "string" || !r.id || r.id.length > 150 ||
      !(r.class_name === null || typeof r.class_name === "string" && r.class_name.length <= 100) ||
      !(r.status === null || typeof r.status === "string" && r.status.length <= 50)) return null;
    rows.push({ id: r.id, class_name: r.class_name, status: r.status });
  }
  if (new Set(rows.map(r => r.id)).size !== rows.length) return null;
  return { requestId, classes: classes as string[], expected: rows };
}

export function dutyReplacementRows(classes: string[], contexts: DutyReportClassContext[]) {
  return classes.map(className => {
    const lessons = contexts.find(c => c.className === className)?.lessons || [];
    const names = [...new Set(lessons.map(l => l.teacherName.trim()).filter(Boolean))];
    const unambiguous = names.length === 1 && lessons.every(l => l.teacherName.trim() === names[0]);
    return {
      class_name: className,
      teacher_name: unambiguous ? names[0] : "",
      subject: unambiguous ? [...new Set(lessons.map(l => l.subject.trim()).filter(Boolean))].join("، ") : "",
    };
  });
}
