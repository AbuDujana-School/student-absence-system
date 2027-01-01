function assertEquals(actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error("Assertion failed: actual and expected values differ.");
  }
}
import {
  safeClassVacancyAssignmentError,
  safeTimetableDayErrorMessage,
  safeTimetableImportError,
} from "../../_shared/timetable_error_safety.ts";

Deno.test("timetable day handler preserves reviewed business validation only", () => {
  assertEquals(
    safeTimetableDayErrorMessage(new Error("نسخة الجدول غير موجودة أو ليست مسودة.")),
    "نسخة الجدول غير موجودة أو ليست مسودة.",
  );
  assertEquals(
    safeTimetableDayErrorMessage(new Error("رقم حصة خارج النطاق للمعلم «اسم غير موثوق»: 9.")),
    "يوجد رقم حصة خارج النطاق في بيانات أحد المعلمين.",
  );
  assertEquals(
    safeTimetableDayErrorMessage(new Error("يجب أن يحتوي يوم الأحد على 65 معلماً بالضبط؛ الموجود 64. راجع التفريغ قبل الحفظ.")),
    "عدد المعلمين في اليوم لا يطابق العدد المعتمد؛ راجع التفريغ قبل الحفظ.",
  );
});

Deno.test("timetable day handler hides raw Postgres and transport errors", () => {
  const result = safeTimetableDayErrorMessage(
    new Error('relation "private.credentials" does not exist at db.internal:5432 password=never-return-this'),
  );
  assertEquals(result, "تعذر معالجة يوم الجدول. تحقق من البيانات ثم أعد المحاولة.");
  assertEquals(result.includes("private.credentials"), false);
  assertEquals(result.includes("db.internal"), false);
  assertEquals(result.includes("never-return-this"), false);
});

Deno.test("timetable import handler returns only exact reviewed SQL business errors", () => {
  assertEquals(safeTimetableImportError(new Error("تعارض: المعلم لديه حصة أخرى في اليوم والفترة نفسيهما.")), {
    status: 409,
    message: "تعارض: المعلم لديه حصة أخرى في اليوم والفترة نفسيهما.",
  });
  assertEquals(safeTimetableImportError(new Error("permission denied for table timetable_weekly_cells")), null);
  assertEquals(safeTimetableImportError(new Error("duplicate key value violates unique constraint internal_idx")), null);
});

Deno.test("class vacancy handler returns only exact reviewed assignment errors", () => {
  assertEquals(safeClassVacancyAssignmentError(new Error("المعلم المحدد ليس لديه حصة فراغ متاحة في هذا الوقت. اختر معلماً آخر.")), {
    status: 409,
    message: "المعلم المحدد ليس لديه حصة فراغ متاحة في هذا الوقت. اختر معلماً آخر.",
  });
  assertEquals(safeClassVacancyAssignmentError(new Error("relation timetable_weekly_cells does not exist")), null);
});
