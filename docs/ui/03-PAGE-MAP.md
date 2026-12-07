# POMS Premium UI — 03 · خريطة صفحات POMS

> المسار = `#<section>` في `App.tsx` (`VALID_SECTIONS`) ما لم يُذكر غيره. الصلاحية = شرط ظهور عنصر القائمة (`ErpShell.navItems`)؛ الخادم هو المرجع الفعلي. **التصميم الجديد لا يغيّر أي مسار أو صلاحية أو سلوك.** «الاختبار» = السويت الموجود الذي يحمي الشاشة ويجب أن يبقى أخضر.

## أ. الإطار العام (يظهر في كل الشاشات — يُنجز أولًا)

| العنصر | الملف | ملاحظات للتصميم |
|---|---|---|
| الشريط الجانبي + الرأس + قائمة الموبايل | `layout/ErpShell.tsx` (745) | تجميع بنود القائمة (19 بندًا مسطّحة) في مجموعات، طيّ الشريط، حالة نشطة واضحة، شارات العدّاد (`pendingReview/pendingPrint/trash`) |
| زر السمة (فاتح/داكن) | `context/ThemeContext.tsx` | واحد فقط في الرأس (قاعدة موجودة). يُضاف خيار «حسب النظام» فقط إن طلبته |
| البحث الشامل Ctrl+K + الصوت | `search/GlobalSearch.tsx`, `search.css` | تجميل فقط؛ لا مساس بالـAPI ولا بصلاحيات النتائج |
| الإشعارات + إرسال مهمة | داخل `ErpShell` + `common/SendTaskModal.tsx` | درج إشعارات موحّد (Drawer) |
| التنبيهات (Toast) | `context/ToastContext.tsx` | tokens + `aria-live` (موجود) |
| الدردشة السريعة | `chat/QuickChat.tsx` | نافذة عائمة موحّدة |
| مؤشرات الاتصال/Offline/تثبيت PWA | `system/ConnectionBadge`, `common/PWAInstallButton` | |
| حدود الأخطاء/التحميل | `common/ErrorBoundary`, Suspense في `App.tsx` | skeleton موحّد بدل «جارٍ التحميل…» |

## ب. الشاشات

| # | الشاشة | المسار / المكوّن | الصلاحية | أنماط حالية | تصميم الهدف | الاختبار |
|---|---|---|---|---|---|---|
| 1 | **الداشبورد** (مدير) | `dashboard` → `dashboards/ExecutiveDashboard` (471) + `c360/DashWidgets` | `dashboard.manager` | 16 recharts، جدول، بطاقات | KPI cards موحّدة، `ChartCard` (lazy + skeleton)، نمط ألوان من tokens | `ui-test` |
| 2 | **الداشبورد** (موظف) | `dashboards/RoleDashboard` (878) | بدونها | 21 recharts | نفس مكوّنات الأعلى؛ تقسيم الملف الضخم لأقسام | `ui-test` |
| 3 | **المواطنون (قائم)** | `citizens` → `citizens/CitizensView` (993) | `citizens.view` (+`legacy` tab) | جدول، استيراد xlsx، نموذج | `DataTable` + نموذج RHF/Zod + استيراد بخطوات | `pw-c360`, `test-completion` |
| 4 | **Citizen 360** (بحث/إحصاء/إدارة) | `citizens360` → `c360/CitizensHub`, `CitizenProfile`, `RegisterWizard`, `CategoriesAdmin` | `c360.view` | نظام CSS مستقل `.c3-*` | **ترحيل `.c3-*` إلى المكوّنات الموحّدة**؛ درج الملف الشخصي، معالج التسجيل بخطوات | `pw-c360`, `test-c360` |
| 5 | **الطلبات (صادر/وارد)** | `requests` → `requests/RequestsView` (1296) | `requests.view` | جدول، نموذج كبير، مرفقات، سجل تاريخ | `DataTable` بحالات ملوّنة، تفاصيل في Drawer، تقسيم الملف | `ui-test`, `test-completion` |
| 6 | **الصادر / الوارد** (مراسلات) | `outgoing`/`incoming` → `c360/CorrespondenceView` | `archive.view` | قائمة + ردود | `DataTable` + مخطط زمني للردود | `pw-c360` |
| 7 | **الوزارات والجهات** | `ministries` → `ministries/MinistriesView` (616) + `whatsapp/MinistryWhatsApp*` | `ministries.view` | جدول، استيراد، واتساب | `DataTable` + بطاقات الجهة | `test-whatsapp` |
| 8 | **دليل المؤسسات والخدمات** | `directory` → `c360/DirectoryView`, `DirectoryAdmin` | `directory.view` | فلاتر، بطاقات، استيراد | بحث/فلاتر موحّدة، بطاقات | `pw-c360` |
| 9 | **الخدمات الصحية** | `health` → `c360/HealthView` | `health.view` | قائمة + توافر | `DataTable` + شارات حالة | `pw-c360` |
| 10 | **الأرشيف** (الذكي) | `archive` → `archive/smart/ArchiveHub` + `SmartArchive`, `DmsDashboard`, `ScannerCenter`, `ClassifyReview`, `AdminPanel`, `ImportDialog`, `PreviewPane`, `dialogs` | `archive.view` | مستكشف مجلدات، معاينة، `dms.css` | شجرة + قائمة + معاينة بتخطيط ثابت؛ نوافذ موحّدة؛ ترحيل `dms-*` | `ui-archive` (27 فحصًا), `pw-archive`, `test-archive` |
| 11 | **الأرشيف القديم والمجلد المحلي** | `archive/ArchiveView` (2006 سطرًا) — تبويب «classic» | `archive.view` | أكبر ملف؛ جدولان، 3 نوافذ | تقسيم إلى أقسام + مكوّنات موحّدة (الأعلى خطرًا) | `ui-test`, `test-completion` |
| 12 | **الخطابات والطباعة** | `letters` → `letters/LetterBuilderView` (721) + `.print-sheet` | `letters.design`/`printing.execute` | محرر خطاب، معاينة ورق، طباعة | الإطار المحيط فقط؛ **ورقة الطباعة والـ@media print لا تُمس** | `ui-test` (+ فحص طباعة يدوي) |
| 13 | **الموظفون والصلاحيات** | `employees` → `employees/EmployeesView` (1085) | `employees.manage` | 3 جداول، مجموعات صلاحيات، إعادة كلمة مرور | `DataTable` + محرّر صلاحيات مجمّع بصريًا (نفس المفاتيح بالضبط) | `test-auth.py`, `ui-test` |
| 14 | **التقارير والتصدير** | `reports` → `reports/ReportsView` (376) | `reports.view` | بطاقات تصدير xlsx/pdf | بطاقات تقارير + معاينة؛ lazy لـxlsx/docx | `ui-test` |
| 15 | **سلة المهملات** | `trash` → `trash/TrashView` (390) | `trash.restore` | جدول، استرجاع/حذف | `DataTable` + تأكيد حذف موحّد (Modal) | `ui-test` |
| 16 | **الدردشة الداخلية** | `messenger` → `chat/ChatWindow` (720), `ChatContext` | `chat.use` | قائمة محادثات + رسائل | تخطيط ثنائي اللوحة، موبايل: لوحة واحدة، فقاعات RTL | `test-chat` |
| 17 | **سجل المراسلات** (مراجعة الدردشة) | `chat_review` → `chat/ChatReviewView` | `chat.review` | جدول + فلاتر | `DataTable` + وضع قراءة فقط واضح | `test-chat` |
| 18 | **إعدادات واتساب** | `whatsapp` → `whatsapp/WhatsAppSettingsView`, `GroupsList`, `GroupFormModal`, `SendDialog` | `whatsapp.view` | نماذج + قوائم | نماذج موحّدة | `test-whatsapp` |
| 19 | **الإعدادات والتدقيق** | `settings` → `settings/SettingsView` (772) + `UpdateSettings` («تحديث البرنامج»), `network/NetworkSettings`, `search/SearchSettings`, `auth/RecoveryKeyPanel` | `settings.manage` | تبويبات، سجل تدقيق، نسخ احتياطي | تنقّل جانبي داخلي للإعدادات؛ سجل التدقيق `DataTable` | `pw-network`, `pw-search`, `test-updater` |
| 20 | **مركز النظام** | `system` → `system/SystemCenter` (249; 10 جداول) | `system.view` (إدارة: `system.manage`) | 7 تبويبات: حالة/أجهزة/وصول عن بُعد/تحديثات/تشخيص/دعم/أمان | بطاقات حالة، جداول موحّدة، شارة اتصال | `pw-system`, `test-system` |
| 21 | **البحث** (نتائج وفلاتر) | `search/GlobalSearch` + `/api/search` | حسب كل مزوّد | لوحة منسدلة + صفحة نتائج | تجميل بنفس المنطق | `pw-search`, `test-search` |
| 22 | **تسجيل الدخول** + نسيان كلمة المرور + تغيير كلمة المرور | `auth/LoginScreen` (470), `ForgotPasswordModal`, `ChangePasswordModal` | عام | نماذج | شاشة دخول بهوية جديدة؛ إتاحة كاملة (لوحة مفاتيح/قارئ شاشة) | `test-auth.py`, `ui-test` |
| 23 | **بوابة تسجيل المواطن** (عامة) | `/register` → `portal/CitizenRegisterPortal` (544) | عامة بلا دخول | نموذج خطوات + QR | موبايل أولًا؛ **أعلى حساسية خصوصية** (بيانات مواطنين) | `pw-register` |

## ج. مكوّنات مشتركة تُستهلك في أكثر من شاشة
`DateInputDMY`, `DistrictSelect`, `DocumentScanInput`, `IdCardCaptureInput`, `AttachmentPreviewModal`, `StatusTag`, `MultiDevicePanel` (+QR)، `SendTaskModal`.

## د. المخاطر حسب الشاشة
- **عالية**: الأرشيف القديم (`ArchiveView` 2006)، الطلبات، الموظفون/الصلاحيات (مفاتيح الصلاحيات يجب ألا تتغير)، الخطاب/الطباعة (دقة الورق).
- **متوسطة**: المواطنون وCitizen 360 (نظام CSS مستقل)، الأرشيف الذكي (اختبار UI حساس للتوقيت)، الدردشة.
- **منخفضة**: سلة المهملات، التقارير، الوزارات، دليل المؤسسات، الصحية.
- **حساسية بيانات**: بوابة التسجيل العامة، الملف الشخصي للمواطن، معاينة صور البطاقات والأرشيف.
