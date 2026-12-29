# تحسين استعلامات دالة `timetable-management` (الإصدار v88)

**الهدف:** تقليص الاستعلامات الثقيلة والمتكررة في دالة Edge Function `supabase/functions/timetable-management/index.ts` بدون أي تغيير على بيانات المعلمين، بيانات الطلاب، الكشوفات، ملفات PDF، أرقام الدخول (`admin_pin`)، أو آلية المصادقة والصلاحيات.

## ملخص التحسينات الأربعة (Verified against live v88)

1. **كاش ذاكري قصير (45 ثانية) لمفاتيح `school_settings` غير الأمنية فقط**
   - المفاتيح المسموح بتخزينها مؤقتاً عبر Allow-list صريحة (`NON_AUTH_SCHOOL_SETTING_KEYS`):
     - `period_timings` (`loadSubstitutionPeriodTimings`)
     - `competition_term_calendar` (`readDutyTeacherLatenessTerms`)
     - `duty_module` (`hasDutyReportAccess` و `canReadDutyReportContext`)
   - **المفاتيح المستثناة نهائياً (تُقرأ مباشرة دائماً من قاعدة البيانات):**
     - `admin_pin` (`hasAdminCredential`, السطر 206)
     - `admin_reserve_access` (`isAdminReserveAccessEnabled`, السطر 429)
   - لا يتم تخزين أي أخطاء قاعدة بيانات في الكاش.

2. **حذف تحميل `loadSubstitutionPeriodTimings()` غير المستخدم في `timetable_substitution_archive` / `timetable_substitution_report`**
   - السطر 782–786: كان يتم تحميل `periodTimings` ضمن `Promise.all` دون استخدامه في الحساب أو الاستجابة.

3. **مسار سريع (Fast-Path) لإجراءَي `timetable_substitution_cancel` و `timetable_substitution_cancel_batch`**
   - الأسطر 1790–1898: كان يتم تحميل:
     - `dayCells` (`timetable_weekly_cells`)
     - `weeklyLoad` (`timetable_weekly_cells`)
     - `pointsLedger` (`timetable_substitution_points_ledger`)
     - `periodTimings` (`school_settings`)
     **قبل** معالجة طلب الإلغاء، رغم أن الإجراءين لا يستخدمان أياً من هذه الجداول (يحتاجان فقط `teacherDirectory()` للتحقق من `actorDepartmentId` و `customReserveScopeAllows`).
   - نقل التحقق من `actorDepartmentId` و `customReserveScopeAllows` وتنفيذ الإلغاء قبل تحميل الجداول الأربعة الثقيلة يحافظ على نفس رسائل الخطأ ونفس الصلاحيات 100%.

4. **إزالة فرع ميت مكرر لـ `timetable_substitution_archive`**
   - السطر 1780 (قائمة الإجراءات) + السطر 1924 + الأسطر 1932–1958: هذا الإجراء مُعالج بالفعل مبكراً في السطر 771 ويعيد استجابة مباشرة (`return reply(...)`) فلا يصل إليه التنفيذ أبداً.

## ضمانات السلامة

- لا تغيير على `students` أو `teachers` أو `attendance` أو `behaviors` أو `classes`.
- لا تغيير على الكشوفات أو تصدير ملفات PDF.
- لا تغيير على `admin_pin` أو `admin_reserve_access` أو الجلسات أو طرق الدخول.
- لم يتم تعديل `main` أو قاعدة البيانات الحية.
- تم اختبار الباتش الموحد باستخدام `patch -p1 --dry-run` على نسخة v88 الحية ونجح بدون أي تعارض.

## التحقق المطلوب بعد التطبيق والنشر

1. تطبيق التعديل على `supabase/functions/timetable-management/index.ts`.
2. تشغيل فحوصات CI والتأكد من نجاحها بالكامل.
3. بعد النشر: مراقبة `pg_stat_statements` و `school_settings.seq_scan` للتأكد من انخفاض الاستعلامات المتكررة على `school_settings` و `timetable_weekly_cells` و `timetable_substitution_points_ledger`.
