# سجل الأدلة والاختبارات — 2026-12-12
## GitHub Actions (تحقق API)
| تشغيل | نتيجة | SHA/ملاحظات |
|---|---|---|
| [48877914764](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/48877914764) | FAILED | ccf8318a، static job 150311438080: PASS type-check, vendor, runtime lock, backup retention, vault, key custody؛ FAIL docs/v5-readiness out of date (npx tsx tools/dev/gen-v5-docs.mts). stages/full-gate skipped. |
| آخر 12 تشغيل للفرع feature (10–11 ديسمبر) | 12 فشل | سبب آخر تشغيل مؤكد من log؛ لا تعميم السبب على كل تشغيل. |
| [48401536546](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/48401536546) | SUCCESS | fbb43ba: static, full-gate, 11 stages جميعها ناجحة |
| [48401560547](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/48401560547) و[48401583665](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/48401583665) | SUCCESS | fbb43ba: build + windows-test ناجحان؛ تقرير rc.2 يذكر 147 فحصًا على 2022/2025 ولا ينقلها لـrc.3 |
| [48403816132](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/48403816132) | SUCCESS | e9843f36: stage ناجح؛ github/picker skipped |
| [48422173582](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/48422173582) | FAILED | 4319580c: setup-over وgithub فشلا دون steps؛ logs 404؛ PENDING-TESTS-RC2 يذكر billing/spending block تاريخيًا، لا نستنتج الحالة الحالية |
rc.3 الأساسي وmain لم يظهر لهما تشغيل في هذا المستودع بفلتر الفرع. لم يُشغّل أو يُعد تشغيل Actions من المركز؛ لا تكاليف ولا نشر. CI الحالية docs-only ignore؛ Windows workflow يؤقت draft release عند تشغيله، ولذلك لم نشغله.
## تسليم محلي موثق (لا إعادة تشغيل الاختبارات)
قراءة logs من الحزمة: c360 180/180؛ lists 116/116؛ portal-security 36/36؛ multiuser 18/18؛ route-auth 7/7 = 357/357. reviewed poms-final-update-verification: 2234 بصمة موقعة وتعديل متعمد مرفوض؛ trial2-prefix: 11 migration/journal مطابقة؛ certificates: CA بقيت وIP القديم رُفض. RESULTS-AR.md يذكر 3794 ملفًا داخل Server ومطابقتها ومراجعة PowerShell/TypeScript/NSIS وفحص الأنماط؛ هذه نتائج التقرير لا إعادة اختبار. المركز أعاد SHA256 للأصول الأربعة، تحقق توقيع القائمة بمفتاح مطابق لـ GitHub وأجرى unzip test بنجاح، المصدر local tree مطابق remote. لا ادعاء أن هذه تحل فشل CI.
## قبل اعتماد T01/T09/T10
- إصلاح static مع الحفاظ على اختبارات V4؛ تشغيل بوابة كاملة + stages isolated PostgreSQL.
- حفظ الأدلة على SHA: التثبيت والترقية من Trial.2/rc.1/rc.2 وفق المسار المدعوم، تراجع failure ونسخ/استعادة وسلامة الترقيات 0013–0018، إعادة تشغيل Windows 10/11 فعليين.
- جهازان Windows وتغيير IP/HTTPS/هوية المكتب، Chrome UI، طابعة حقيقية؛ اختبر ضغط الذاكرة/TEMP للمثبت.
- توقيع Authenticode غير موجود؛ لا شراء بدون إذن؛ لا اعتماد ضمني.
- Android/iOS actual install, offline/reconnect, revocation, push fallback, tamper/replay/no sensitive fields, regression.
- لا تقبل أي نتيجة دون ref، بيئة، تاريخ، أمر، exit code وملخص فشل/نجاح؛ لا تخزين بيانات/أسرار في artifacts. 

## تحديث 2 — Claude / Codex
| الدليل | النتيجة | تحقق المركز |
|---|---|---|
| Claude npm test | 22/22 (مبلغ عنه) | لا شيفرة/سجل بعد |
| Claude vectors | 39 ناجحة عبر مسارين، golden عبر 3 بيئات (مبلغ عنه) | غير مستقل |
| Claude Chrome 152 headless | 31/31، 8 screenshots (مبلغ عنه) | غير مستقل؛ لا Android/iOS/Safari |
| Claude Push | simulation فقط | فعلي لم يُختبر، لا إذن |
| Claude HTTPS install وcrypto review | غير منفذ | حواجز قبول |
| [49035444024](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024) | SUCCESS على 049c63cb | تحقق API: static و11 stages ناجحة؛ full-gate skipped |
رأس إصلاح Codex 9b10e752؛ commit الأخير يضيف تقريرًا فقط. [T01 report](https://github.com/abdobadran11/POMS-V4-STABLE/blob/fix/v4.3-baseline/docs/T01-BASELINE-REVIEW-AR.md) يذكر مراجعة migration/restore صناعية وقيود التشغيل المحلي. لم يعد المركز تشغيلها. Windows الحقيقي معلق؛ لا قبول كامل.

**تصحيح:** عُثر لاحقًا على ملفات الشيفرة والأدلة محليًا وأُجريت مراجعة أولية مستقلة. سجل المتصفح المقدم يحتوي النتائج المبلغ عنها، ولا يثبت اختبار أجهزة فعلية. لا اعتماد مستقل كامل، ولا نشر للتفاصيل الأمنية الداخلية هنا.

## تحديث 3 — مراجعة مستقلة لتسليم T01
| البند | الدليل | الحكم |
|---|---|---|
| هوية اختبار 049c63cb | GitHub run 49035444024 event push، tree d10291c... | مطابق |
| static + 11 stages | جميع jobs success، C360 log 180/180 و218/218، network 39/39 و17/17 | متحقق من GitHub |
| full-gate job 150829225495 | skipped | ليس ناجحًا ولا فاشلًا |
| GitHub audit informational | log npm audit --omit=dev، 11 moderate، exit غير حاجب | لا ادعاء خلو التبعيات من المخاطر؛ يبقى triage سابق ومراجعة قبل الإصدار |
| فرق رأس الفرع عن الالتزام المختبر | تقرير Markdown فقط | متحقق |
| مقارنة فرع المراسلات → T01 | 10 ملفات؛ لا server/drizzle/windows | متحقق من GitHub وgit محلي |
| migrations | 19 ملفًا و19 مدخل journal فريدًا متصاعدًا؛ مطابقة القديمة وعدم تغيير migrations في T01 | فحص ملفات مستقل ناجح؛ الاستعادة التشغيلية من تقرير Codex فقط |
| Windows 10/11 فعلي، اتصال جهازين وطباعة | لا دليل جديد | معلق |
[تقرير Codex](https://github.com/abdobadran11/POMS-V4-STABLE/blob/fix/v4.3-baseline/docs/T01-BASELINE-REVIEW-AR.md)، [C360](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224222)، [Network](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49035444024/job/150829224225). لا إعادة تشغيل DB أو Windows من المركز. قبول تغييرات الإصلاحات لا يساوي قبول الحزمة أو الإنتاج.

## تحديث 4 — تحقق المرحلة الثانية لـMonitor
| الاختبار/الأدلة | نتيجة المركز |
|---|---|
| SHA256SUMS المصدر | 117/117 مطابقة |
| أرشيف الحفظ | بصمة الملف ناجحة؛ 117 ملفًا مطابقًا للقائمة داخل الأرشيف؛ القائمة نفسها مطابقة |
| اختبارات Node المستقلة دون build suite | 36 ناجحة، 0 فشل، 1 skip تحت Node؛ crosscheck Python مباشرة ناجح |
| متجهات التوافق | 45/45 WebCrypto و45/45 fallback |
| build suite ضمن npm test | تعذر spawnSync (EPERM في بيئة المركز)، لا اعتماد 45/45 مجمّعة مستقلة ولا فشل وظيفي مثبت |
| بناء synthetic + production مباشرة | ناجح؛ تكرار البناء يعطي قوائم SHA متطابقة؛ تحقق بنيوي ناجح |
| سجل Chrome المرفق | 33/33 على المصدر، 33/33 بناء صناعي، 17/17 بناء production؛ قرأ المركز الأدلة ولم يعد تشغيل Chrome |
| Android/iOS وSafari وPush حقيقي | غير مختبر |
لا تدقيق تشفير مستقل كامل؛ التفاصيل الأمنية الداخلية في مراجعة خاصة. لا تفعيل أو اعتماد للمشروع للإنتاج.

## تحديث 5 — Windows T01
| الاختبار | نتيجة المركز |
|---|---|
| مطابقة source tree e3b14637 مع 049c63cb | متحقق |
| رأس الفرع local/remote tree d3e6f6b | متحقق؛ وثيقتان فقط |
| SHA256SUMS 4 أصول | 4/4 متحقق |
| Ed25519 قائمة البصمات + مطابقة public key GitHub | متحقق |
| ZIP الكامل وبصمة الأرشيف واستخراج/مطابقة الأصول الأربعة | متحقق |
| 3794/2234 وفحص الحزمة الداخلية ورفض العبث | سجلات Codex موجودة؛ لم يعِد المركز الاختبارات الداخلية |
| 49038109222 static + 11 stages | success 12/12 |
| 49038109222 full-gate | in_progress (لم يصدر conclusion وقت الفحص) |
| W01–W13 Windows 10/11 | لم ينفذ؛ لا اعتماد |
الأصول غير منشورة، مثبتات EXE غير Authenticode. لا اختبار تشغيل في المكتب. نسبة وظائف الاختبار الحالية ليست نسبة قبول المشروع.

## تحديث 6 — Full Gate النهائي
[Run 49038109222](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49038109222) 13/13 jobs success، Full Gate 150837941014 GATE OK (all). قرأ المركز السجل الفعلي وحفظ نسخته محليًا. Artifact gate-all ID 16645475261، 15,137,482 bytes، API expiry 2026-12-19T23:32:43Z، تم تنزيل مرجع الملف عبر GitHub connector؛ لا ادعاء حساب SHA للـZIP المستقل. نتائج مختارة من السجل: C360 180/180، Archive 143/143، Eforms 127/127، A11y 218/218، Lists 116/116، Network 39/39 وChrome 17/17، Backup 39/39 وHardening 45/45، Security API 26/26. راجع التقرير لبقية المجموعات؛ لا جمع للعدادات المكررة. اختبار الصوت SKIP؛ audit معلوماتي؛ لا نتائج Windows حقيقية. لا فشل جديد يستدعي إصلاحًا. قبول الأساس البرمجي فقط.

## تحديث 8 — T02
| الدليل | نتيجة المركز |
|---|---|
| CI 49088371317، source 22882bba | success، 12/12 وظائف؛ full-gate skipped |
| static | 12/12 activity math، GATE OK |
| functional | 119/119 API/DB، 20/20 multiuser، 2/2 restart، 17/17 Chrome، 10/10 bootguard |
| c360 | 180/180، accessibility 218/218، shell 77/77 |
| backup | 39/39، hardening 45/45، policy 6/6 |
| اختبار مستقل محلي | 12/12 activity math، 1000/1000 حالات اتحاد فترات/منع التكرار (synthetic) |
| ملفات الترحيلات | 0019 فقط أضيف، journal 20 وprefix القديم مطابق؛ تحقق ملفات مستقل، دمج DB من تقرير المطور |
| local/remote tree، الفرق عن SHA المختبر | مطابق، تقرير توثيقي فقط بعد الكود |
| Full Gate في T02 وWindows | غير منفذين؛ بوابة التحقق النهائي قائمة |
[تقرير T02](https://github.com/abdobadran11/POMS-V4-STABLE/blob/codex/v4.3-core/docs/T02-ACTIVITY-AR.md)، [Actions](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49088371317). لا جمع للعدادات المكررة. لا اختبار صوت كما في الإعداد السابق.

## تحديث 9 — Monitor خاص، مرحلة الحفظ
| الدليل | النتيجة |
|---|---|
| GitHub repo/branches/commit/tree | private؛ main محفوظ؛ فرع Claude وشجرة المصدر متحققان |
| checkout المحلي + manifest | نظيف ومطابق؛ 121/121 بصمات |
| أرشيف الحفظ الجديد | تحقق SHA256 ناجح |
| اختبارات إعادة المركز | 36 ناجحة و1 skip في Node، Python golden مباشر ناجح؛ مجموعة build الكاملة سبق أن تعذرت في بيئة المركز |
| تقرير Claude 45/45 Node، Chrome 33/33 + 33/33 + 17/17 | سجلات مرفقة؛ لم تُعاد Chrome من المركز |
| V2 | وثائق ومواصفات فقط، لا تنفيذ/متجهات مولدة، لا قبول تشفيري |
Android/iOS/Safari/HTTPS/Push الفعلي والمراجعة المستقلة غير مكتملة.

## تحديث 10 — Monitor، مراجعة V2 الثانية
| الدليل | النتيجة |
|---|---|
| GitHub head/tree/main | متحقق |
| checkout المحلي | نظيف ويطابق الشجرة |
| SHA256SUMS | 126/126 |
| إعادة المركز للاختبارات | 36 pass، 1 skip تحت Node؛ Python golden مباشر ناجح |
| مقارنة الفرع | لا تعديل app/؛ وثائق/أداة probe جديدة |
| تقرير Claude npm test 45/45 | مُبلغ عنه؛ لا إعادة تشغيل Chrome لأن app/ غير متغير |
| probe evidence | Chrome 152/Linux فقط؛ لا دليل Android/iOS/Safari/PRF فعلي |
| V2 vectors/library/live | لم تُنفّذ ولم تُثبّت، لا قبول نهائي |

