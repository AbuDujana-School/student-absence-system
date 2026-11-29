export interface DutyTeacherLatenessLesson {
  teacherName?: unknown;
  subject?: unknown;
}

export interface DutyTeacherLatenessClassContext {
  className?: unknown;
  lessons?: DutyTeacherLatenessLesson[];
}

export interface DutyTeacherLatenessEvent {
  teacherName: string;
  classNames: string[];
  subjects: string[];
}

function normalizedTeacherKey(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, "")
    .trim();
}

function uniqueText(values: string[]): string[] {
  return [...new Set(values.map(value => String(value || "").trim()).filter(Boolean))];
}

/**
 * Builds one report event per teacher and period, not one per class.
 * A teacher covering several classes in the same reported period is counted once.
 */
export function buildDutyTeacherLatenessEvents(
  contexts: DutyTeacherLatenessClassContext[],
): DutyTeacherLatenessEvent[] {
  const teachers = new Map<string, DutyTeacherLatenessEvent>();
  for (const context of Array.isArray(contexts) ? contexts : []) {
    const className = String(context?.className ?? "").trim();
    if (!className) continue;
    for (const lesson of Array.isArray(context?.lessons) ? context.lessons : []) {
      const teacherName = String(lesson?.teacherName ?? "").trim();
      const teacherKey = normalizedTeacherKey(teacherName);
      if (!teacherKey) continue;
      let event = teachers.get(teacherKey);
      if (!event) {
        event = { teacherName, classNames: [], subjects: [] };
        teachers.set(teacherKey, event);
      }
      event.classNames.push(className);
      const subject = String(lesson?.subject ?? "").trim();
      if (subject) event.subjects.push(subject);
    }
  }
  return [...teachers.values()]
    .map(event => ({
      teacherName: event.teacherName,
      classNames: uniqueText(event.classNames),
      subjects: uniqueText(event.subjects),
    }))
    .sort((a, b) => a.teacherName.localeCompare(b.teacherName, "ar"));
}

/** Only an explicit report grant or the reports-center grant may read this report. */
export function hasDutyTeacherLatenessReportGrant(
  permissionsValue: unknown,
  adminRecordsCenterGrant = false,
): boolean {
  const permissions = permissionsValue && typeof permissionsValue === "object" && !Array.isArray(permissionsValue)
    ? permissionsValue as Record<string, unknown> : {};
  const overrides = permissions.additionalAdminOverrides && typeof permissions.additionalAdminOverrides === "object" && !Array.isArray(permissions.additionalAdminOverrides)
    ? permissions.additionalAdminOverrides as Record<string, unknown> : {};
  return adminRecordsCenterGrant ||
    permissions.reportDutyTeacherLateness === true ||
    overrides.reportDutyTeacherLateness === true;
}
