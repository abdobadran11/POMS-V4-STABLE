# 10 — بنية جلب البيانات (قبل وبعد المرحلة 3.5)

## 1) قبل: كل شيء عند تسجيل الدخول
`usePomsData()` كان يستدعي `GET /api/data` مرة واحدة (وبعد كل عملية إضافة/تعديل/حذف عبر `refresh()`)، والرد يحوي **كل** الجداول:
`citizens, requests, requestHistory, requestMinistries, ministries, secretariats, employees, archiveDocs, letterTemplates, printedDocs (مع renderedContent كاملًا), notifications, trashItems (مع الحمولة), whatsappGroups/Templates, auditLogs, backups, officeSettings, customDistricts, officeBaseDir, storageStats (يمشي على الملفات في كل نداء)`.

الحجم الخام: 8.1 MB (3k) · 26 MB (10k) · 131 MB (50k). `App.tsx` يمرّر المصفوفات الكاملة لكل الشاشات، ويحسب منها الشارات (`citizens.filter(...)`) والإحصاءات.

## 2) خريطة الاستهلاك (من يقرأ ماذا)
| المستهلك | كان يقرأ | الآن |
|---|---|---|
| CitizensView | citizens كاملة | `/api/lists/citizens` (صفحات + بحث/فرز/فلاتر في SQL) |
| RequestsView | requests + requestHistory + requestMinistries + citizens | `/api/lists/requests`، تفاصيل/سجل `/api/lists/requests/:id`، منتقي المواطن `/api/lists/lookup/citizens` |
| MinistriesView | ministries + requests (لعدّ الطلبات) | `/api/lists/ministries` (الأعداد من SQL) |
| ExecutiveDashboard | `/api/dashboard` (مجمّع أصلًا) + requests للتفاصيل | نفس المجمّع + تفاصيل عبر `/api/lists/requests` بالفلاتر |
| RoleDashboard (موظف) | requests/citizens/auditLogs كاملة | `/api/lists/dashboard/role` (ملخّص من الخادم) |
| شارات الشريط الجانبي | `citizens.filter(...)`، `requests.filter(...)` | `/api/lists/counts` (مرتبط بالصلاحيات) |
| Shell / WhatsApp / بحث عام | citizens/requests/archive | البحث العام يعمل على `/api/search` أصلًا؛ زر واتساب للوزارة يستعمل `ministryLinks` في صف الطلب |
| letters, employees(أداء), reports, settings, archive(كلاسيكي), trash, chat, messenger | المصفوفات الكاملة | **لم تُرحَّل بعد**: تُحمَّل عند أول فتح للشاشة عبر `ensure(keys)` (انظر 4) |

## 3) الواجهات الجديدة
- `GET /api/data?scope=core` — بيانات مرجعية صغيرة: ministries, secretariats, employees, letterTemplates, notifications, whatsapp*, backups, officeSettings, customDistricts, officeBaseDir (≈ 32 KB).
- `GET /api/data?scope=heavy&keys=a,b` — الجداول الثقيلة بالاسم عند الحاجة فقط (citizens, requests, requestHistory, requestMinistries, archiveDocs, auditLogs, printedDocs, trashItems, storageStats).
- `GET /api/data` بلا scope — الرد القديم كاملًا (توافق مؤقت لأي عميل قديم).
- `GET /api/lists/{citizens,requests,ministries}` — `page, pageSize(≤200), q, sort, dir`، فلاتر نوعية، والرد `{rows,total,page,pageSize,facets?}`؛ `ids=1` يعيد كل المعرّفات المطابقة (تحديد الكل عبر الصفحات) و`all=1` يعيد كل الصفوف (سقف 100,000) للتصدير؛ `POST …/by-ids` للتصدير المحدد.
- `GET /api/lists/counts` · `GET /api/lists/dashboard/role` · `GET /api/lists/lookup/citizens`.

## 4) قواعد الأمان والصحة
- كل مسار يتحقق من الصلاحية نفسها التي كان يفرضها `/api/data` (`citizens.view`, `requests.view`, `ministries.view`)؛ غير المصرّح → 403/مصفوفة فارغة كما في القديم.
- البحث يستعمل معاملات مربوطة (drizzle) مع تهريب `% _ \`؛ لا يوجد دمج نصوص في SQL إلا للأعمدة من قائمة بيضاء.
- الإجماليات (`total`, `counts`, لوحة المدير) تأتي من `count(*)` على الخادم، لا من طول الصفحة.
- صور البطاقات والمرفقات لا تُرسل ضمن أي قائمة؛ تبقى على مساراتها المحمية الحالية وتُجلب عند الطلب.
- سجل التدقيق: لم يتغير؛ قراءة القوائم لا تكتب سجلًا (كما كان `/api/data`).
- التحديث بعد إضافة/تعديل/حذف/استرجاع: `refresh()` يرفع `dataVersion` فتُعيد `useServerList` الجلب تلقائيًا.

## 5) آلية `ensure(keys)` للشاشات غير المرحَّلة
`NEEDS[activeSection]` في `App.tsx` يحدد المفاتيح الثقيلة لكل شاشة؛ تُجلب مرة واحدة عند أول فتح (ثم تُحدَّث تلقائيًا في كل `refresh()` إن كانت محمّلة). بهذا تبقى هذه الشاشات تعمل كما هي دون إعادة كتابة، ولا يدفع المستخدم ثمنها عند تسجيل الدخول.
