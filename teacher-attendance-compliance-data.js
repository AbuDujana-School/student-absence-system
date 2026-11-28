/* Narrow, server-fed attendance index for the teacher compliance report. */
(function (root) {
  "use strict";
  function normalize(value) {
    return String(value || "").normalize("NFKC")
      .replace(/[\u064b-\u065f\u0670\u0640]/g, "")
      .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ؤ/g, "و")
      .replace(/ئ/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, "").trim();
  }
  function slotKey(date, period, className) {
    return String(date || "") + "|" + Number(period) + "|" + normalize(className);
  }
  function buildSavedAttendanceIndex(records, from, to, today) {
    if (!Array.isArray(records)) throw new Error("لم يرسل الخادم سجلات الرصد المحفوظة؛ أوقفنا احتساب التقرير حتى لا تظهر نتائج غير صحيحة.");
    const saved = new Map();
    records.forEach(function (session) {
      if (!session || typeof session !== "object") return;
      const date = String(session.date || session.date_str || "");
      const className = String(session.className || session.class_name || "");
      const period = Number(session.period);
      const teacher = String(session.teacher || session.teacherName || session.teacher_name || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to || date > today ||
          !className || !Number.isInteger(period) || period < 1 || period > 8 || !teacher) return;
      saved.set(slotKey(date, period, className), normalize(teacher));
    });
    return saved;
  }
  root.TeacherAttendanceComplianceData = Object.freeze({ buildSavedAttendanceIndex: buildSavedAttendanceIndex });
})(window);
