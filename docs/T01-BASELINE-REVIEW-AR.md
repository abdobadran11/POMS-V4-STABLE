# T01 — تثبيت أساس POMS V4.3.0
**الحالة:** جاهز للمراجعة؛ static وجميع مراحل CI الإحدى عشرة نجحت، وWindows 10/11 الحقيقي ما زال مطلوبًا قبل قبول T01. لا بدء لـT02 قبل الاعتماد.

## الهوية
- المستودع `abdobadran11/POMS-V4-STABLE`؛ الفرع `fix/v4.3-baseline`.
- أصل الفرع البعيد هو `ccf8318a2968ba9478d6ab1a4c3ef0b492f3f53e`، شجرته `341f82b28800e9bab92fdae77aa5b7872484dece`. البداية المحلية النظيفة `0e5bde23e45d21631b2032cc4f198cd35c2fcaae` لها نفس شجرة المصدر. تاريخ الالتزامات المحلي والبعيد مختلف، وتحقق تطابق الشجرة عند كل رفع.
- الالتزام المختبر على GitHub: [049c63cb](https://github.com/abdobadran11/POMS-V4-STABLE/commit/049c63cbe0a1e1e9aff4a7c2fec9cb986de1c4b9)، شجرة `d10291c1aea5762075c3c34f8b651236026deee7`، المحلي `e3b14637cf1630e48997749509aaae1595de0b00`. تقرير التوثيق هذا فقط يأتي بعد الشجرة المختبرة.
- المرجع: [سجل التنسيق](https://github.com/abdobadran11/POMS-V4-STABLE/tree/coordination/v4.3.0) عند `5dab832dc77eebbead2d8a352c71c98dae663881`. احتفظ المركز وحده بملكية سجل التنسيق.
- main وفرعا RC.3 والمراسلات مطابقون للرؤوس المسجلة. لا دمج أو force push أو إصدار جديد أو تعديل مستودع V5. لا فرع core أو تطوير T02.

## أسباب الفشل والإصلاح
1. [48877914764](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/48877914764): بوابة static فشلت بسبب وثائق قديمة. أُعيد التوليد في V4 فقط: 347 مسار HTTP، 87 جدولًا، 82 صلاحية، 19 ترحيلًا. إصلاح حل مصفوفات middleware المتداخلة في مولد التوثيق كي لا تُوصف مسارات المسودات خطأً بأنها عامة. Design tokens لم تتغير. الالتزام [c0946543](https://github.com/abdobadran11/POMS-V4-STABLE/commit/c0946543558a6f135c219a298f5851396d11999b).
2. [49033946246](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49033946246): static نجحت، لكن network فشل لأن اختبارًا قديمًا توقع HTTP 302 لطلب تسجيل الدخول، بينما rc.3 ترفضه بـ503. صحح الاختبار ليستخدم بيانات اعتماد **تجريبية** صحيحة ويتحقق من الرفض الصريح وعدم إصدار cookie/redirect وCache-Control؛ أضيف اختبار رفض قراءة API محمية عبر HTTP. تحديث وصف الشبكة؛ لا تغيير للخادم. الالتزام [e1b5de45](https://github.com/abdobadran11/POMS-V4-STABLE/commit/e1b5de4589d762717ae9811ea6ce2de6b9dab365). أُلغي بعض عمل الجولة الأولى تلقائيًا مع الدفع التالي.
3. [49034265122](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49034265122): static وعشر مراحل نجحت، وC360 API نجح 180/180، لكن فحص الهاتف أخفق في أربع حالات لأزرار أرقام المراسلات بعرض 39px وحقل رفع الفورمة بارتفاع 24px. عولجت أحجام اللمس إلى 44px دون إضعاف الاختبارات. الالتزام 049c63cb.
4. [49035444024](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024): الحالة النهائية success على 049c63cb.

## الملفات المعدلة بالنسبة للأصل
- docs/v5-readiness/API-CONTRACTS.md
- docs/v5-readiness/DATABASE.md
- docs/v5-readiness/MIGRATIONS.md
- docs/v5-readiness/PERMISSIONS.md
- tools/dev/gen-v5-docs.mts
- tests/e2e/test-network.mjs
- docs/NETWORK.md
- src/components/c360/c360.css
- src/components/letters/LetterBuilderView.tsx

حزمة الاختبارات لم تُعطّل. ملفات server/ وdrizzle/ وwindows/ لم تتغير. هذا التقرير جديد؛ ليس جزءًا من شجرة الكود المختبرة.

## نتائج CI على 049c63cb
GitHub-hosted Ubuntu 24.04 / PostgreSQL 18 / Chrome، بيانات صناعية معزولة. الأمر لكل مرحلة `bash tools/cloud/gate.sh <stage>`. جميع الصفوف أدناه success (exit 0).
| المرحلة | Job |
|---|---|
| static | [150829071239](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829071239) |
| security | [150829224210](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224210) |
| archive | [150829224220](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224220) |
| c360 | [150829224222](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224222) |
| network | [150829224225](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224225) |
| search | [150829224229](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224229) |
| eforms | [150829224254](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224254) |
| completion | [150829224267](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224267) |
| backup | [150829224268](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224268) |
| system | [150829224281](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224281) |
| connectivity | [150829224340](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224340) |
| functional | [150829224355](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224355) |

C360: 180/180 API، 218/218 وصول/أحجام لمس، 116/116 قوائم، 7/7 حماية المسارات و36/36 أمان البوابة؛ بقية حزم C360 نجحت أيضًا. Network: 39/39 API و17/17 Chrome. لا نجمع الأعداد المكررة بين المراحل. Voice معطلة في CI وفق الإعداد الموجود لعدم توفر النموذج والعينات، ولا تعتبر ناجحة. وظيفة full-gate المجمعة [150829225495](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829225495) تخطيت طبقًا لشرط workflow على push؛ لم تُشغّل يدويًا. مراحل CI ليست اختبار Windows الحقيقي.

## مراجعة الترحيلات 0013–0018
- تحقق byte-for-byte من 0000–0012 مقابل rc.3 الأساسي، وسجل journal مطابق في البادئة و19 رقمًا فريدًا بترتيب زمني تصاعدي. تحقق `git diff --exit-code feature/v4-correspondence-workflow..HEAD -- drizzle` من عدم تعديل أي migration أثناء T01.
- 0013: إضافة جداول الإصدارات والنسخ الرسمية، وفئات بيانات الردّ الجديدة nullable؛ لا حذف صفوف سابقة.
- 0014: إضافة PDF binary nullable؛ النسخ القديمة تحتفظ ببياناتها الوصفية ولا يُدّعى توفر PDF تاريخي غير محفوظ.
- 0015: حقول الإلغاء والتسليم وإثباته nullable.
- 0016: جدول مسودات مستقل بمفتاح مركب لصاحب المسودة ورقمها؛ لا استبدال للجداول القديمة.
- 0017: تاريخ وبيانات المتابعة nullable للخطابات السابقة.
- 0018: جدول الفورمات وإضافة فورمة ابتدائية باستخدام ON CONFLICT DO NOTHING؛ لا استبدال للفورمات الموجودة.

تجربة PostgreSQL 18 المحلية على cluster مؤقت TCP 127.0.0.1 ومنفذ 55517: باستخدام `node --import tsx scripts/migrate.ts` و`POMS_MIGRATIONS_DIR` لكل بادئة من 0012 إلى 0018، أُنشئت بيانات صناعية لموظف ومواطن وطلب ووثيقة أرشيف ومراسلة وردّ سابق. راجعنا بقاء قيم الصفوف السابقة (خمسة snapshots متطابقة والرد القديم موجود)، وأضاف الاختبار نسخة قديمة ثم PDF binary وبيانات تسليم ومسودة وتاريخ متابعة؛ احتُفظ بها جميعًا بعد الترقية، وفورمة ابتدائية واحدة. إعادة تنفيذ 0018 لا تضيف سجل ترحيل أو فورمة أخرى. اختبار `pg_dump -Fc` ثم `pg_restore --exit-on-error` في قاعدة اختبار ثانية أثبت بقاء بيانات PDF وإثبات التسليم. Exit 0. هذا إثبات ترحيل SQL واستعادة PostgreSQL معزولة، وليس ترقية EXE أو إثبات جميع بيانات المكتب ومرفقاته. البوابة backup السحابية ناجحة منفصلًا.

## البوابة المحلية
`bash tools/cloud/gate.sh static`: التشغيل الأول تعذر عند IPC الخاص بـtsx (EPERM)، ثم نجحت البوابة كاملة exit 0 باستعمال shim محلي لـnpx tsx يشغّل `node --import tsx` مع نفس الفحوص على الالتزام المحلي f6d1da5. فحص توليد الوثائق أعيد على e3b1463. كل تعديلات النقل المحلية كانت خارج الفرع وذات عمر مؤقت.

`bash tools/cloud/gate.sh all`: جرت المحاولة في worktree منفصل على f6d1da5، مع نفس shim، وTCP فقط لـPostgreSQL لتفادي قيود Unix socket، وPOMS_TEST_HTTPS_PORT=3445 (من gate)، وPOMS_SKIP_VOICE=1. Exit 1. تعطل Chrome المحلي (socket EPERM وإنشاء profile headless)، ولم يتوفر IP خاص في بيئة التنفيذ، فتعذر اختبار شبكة LAN وHTTPS وأنتج search URL غير صالح. لم تتغير assertions. من الشواهد المحلية: 180/180 C360، 116/116 lists، 107/107 functional، 18/18 multiuser، 39/39 backup، 45/45 backup-hardening، 122/122 system API، 23/23 updater، 16/16 bundle-budget. لا تُحتسب الاختبارات التي تعذرت. حُذف worktree التجريبي بعد الانتهاء. التشغيل المحلي أقدم من تعديل اختبار LAN وتصحيح CSS، أما CI النهائي فشمل التعديلات كلها.

## ما زال متبقيًا قبل القبول الفعلي
1. تثبيت السيرفر والعميل على Windows 10/11 مستقلين، إنشاء حساب المدير، إعادة التشغيل والتحقق من الخدمات، بدء Chrome من الاختصار.
2. ترقية Trial.2 إلى حزمة RC.3 المرشحة مع حسابات وطلبات ووثائق وأرشيف صناعي، أخذ نسخة احتياطية، مقارنة الصفوف وبصمات المرفقات. اختبار الترقية فوق إصدار قائم، إعادة التثبيت، التراجع عن فشل مصطنع، الاستعادة على جهاز جديد، واختبار مركز التحديث الحقيقي إذا تم اعتماده (تقرير rc.2 الأقدم لا يثبت هذه الحالة).
3. اختبار تغيير عنوان IP، اكتشاف العميل UDP، إعادة فتح الاختصار، شهادة HTTPS، رفض خادم مختلف وقواعد جدار الحماية على جهازي Windows. التبويب المفتوح لا ينتقل تلقائيًا إلى عنوان جديد.
4. معايرة طباعة A4 حقيقية، صفحات متعددة، الرمادي والورق المطبوع، قراءة كود النسخة بعد التصوير والطباعة.
5. اختبار موارد RAM/TEMP أثناء التثبيت. مثبتات EXE غير موقعة Authenticode. حزمة التحديث موقعة. لا شراء شهادة دون إذن.
6. full-gate السحابي المجمّع لم يُشغّل؛ التشغيل المحلي المجمّع غير أخضر للقيود أعلاه. نتيجة المراحل الإحدى عشرة السحابية خضراء.

لا يثبت هذا التقرير اعتماد الإصدار أو تشغيله على أجهزة المكتب. حزمة Windows السابقة محلية وبقيت دون إعادة بناء أو رفع. لا تعديلات غير مرفوعة تخص T01 بعد رفع التقرير. المرحلة التالية بعد قبول المركز T02 على فرع مستقل حسب TASKS.md.
