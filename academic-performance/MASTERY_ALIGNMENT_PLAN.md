# خطة المواءمة التنفيذية — ربط محرك الإتقان ومصنّف البوابة بقسم `academic-performance`

## الحالة الحالية
تم إنشاء هذه الطبقة كوحدة **إضافية غير متداخلة (Additive)** على فرع `feat/academic-mastery-bridge-20261230` (المبني على PR #1170) **دون تعديل `main` أو أي جدول في Supabase أو أي ملف قائم**.

## الملفات الجديدة على هذا الفرع
- `academic-performance/mastery-grade-scale-adapter.mjs`:
  - `resolveScoreStructure(gradeScales, context)` — يربط `academic_grade_scales` (`class_subject > grade_subject > grade > default 40/60`) بمحرك `mastery-engine.mjs`.
  - `classifyStudentDiagnostic(row, options)` — مصفوفة التشخيص 2×2 بين التقويم المستمر والاختبار النهائي.
  - `buildAlignedMasteryBundle(rows, options)` — حزمة الإتقان المُجمّع + الرسوم + أولويات التدخل (العدد الفعلي + النسبة) + الطلبة متعددو التعثر.
  - `buildPortalImportPreview(parsedSheets, options)` — تحويل مخرجات `oman-portal-parser.mjs` إلى حمولة معاينة وفحص أخطاء متوافقة مع بوابة الاعتماد الحالية (منع الاستيراد الصامت، منع التكرار، كشف الدرجات خارج النطاق).
  - `formatClassCodeLtr(value)` — عزل اتجاه `LTR` لصيغ الصفوف والشعب مثل `11/3` و`10/4` في واجهات RTL والطباعة.
- `tests/academic-mastery-bridge.test.mjs`: اختبارات وحدة تغطي الأولوية الهرمية، عزل LTR، مصفوفة التشخيص، الطلبة متعددي التعثر، ومنع الاستيراد الصامت.

## نقاط الربط الثلاث المطلوبة لاحقًا داخل الملفات القائمة
> ملاحظة أمان: لم تُعدَّل الملفات التالية في هذه الدفعة حتى يتسنى مراجعة محتواها الكامل وربطها ضمن PR واحد مختبر بمتصفح Chromium:

1. **`academic-performance/academic-import.worker.js`**
   - عند اكتشاف ترويسة البوابة التعليمية (`كشف مراجعة إدخال الدرجات`)، يُستدعى `parseOmanPortalSheetMatrix` ثم `buildPortalImportPreview` لإرسال المعاينة وتقرير الأخطاء إلى واجهة الاعتماد الحالية دون تغيير مسار الحفظ السحابي.
2. **`academic-performance/academic-performance.js`**
   - بعد جلب `academic_results` المصرح بها عبر `beneficiary-scope.js` و`academic_grade_scales` للفترة المختارة، يُستدعى `buildAlignedMasteryBundle(rows, { gradeScales })`.
   - عدم عرض أي بيانات `SAMPLE` تجريبية داخل لوحة الإنتاج.
3. **`academic-performance/academic-performance.html`**
   - إضافة قسم/تبويب **الإتقان والفجوة (40 + 60)** بنفس أصناف التصميم في `academic-performance.css` (الفاتح/الداكن) ويعرض:
     - نسبة الإتقان المُجمّعة مع `denominatorNote`.
     - مصفوفة التشخيص الرباعية (مستقر مجيد / فجوة سلبية / متذبذب / أولوية علاجية قصوى).
     - أولويات التدخل حسب العدد الفعلي والنسبة + قائمة الطلبة متعددي التعثر.
   - الإبقاء على `mastery-dashboard.html` كصفحة معاينة مستقلة مؤقتًا (أو إزالتها من القائمة الرئيسية) حتى اعتماد الدمج النهائي.

## ضوابط غير متجاوزة
- لا يتم الدمج في `main` إلا بعد نجاح جميع فحوصات CI ومراجعة الفروقات وموافقة المالك.
- لا تُخزَّن درجات الطلبة بشكل دائم في `localStorage` أو `IndexedDB` على أجهزة مشتركة.
- لا تُعدَّل جداول الغياب والسلوك أو غرفة عمليات الاختبارات النهائية.
