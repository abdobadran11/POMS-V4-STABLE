# POMS Premium UI — 01 · جرد الوضع الحالي

> مرحلة الفحص والتخطيط فقط. لم يُثبَّت أي شيء ولم يُعدَّل أي كود. القياسات من `develop` عند `9787c20` (الإصدار 4.1.0-trial.2) وبناء `vite build` على worktree معزول.

## 1. المكدّس الفعلي للواجهة
React 19.0 · Vite 8 · Tailwind 4 (`@tailwindcss/vite`، بلا ملف config) · lucide-react · recharts 3 · xlsx · docx · qrcode · pptx-preview (lazy) · pdfjs-dist (lazy) · PWA عبر `vite-plugin-pwa`. الخط Cairo + IBM Plex Mono **محلّيان** في `public/fonts` (لا CDN — يعمل على LAN بلا إنترنت). لا توجد مكتبة مكوّنات؛ كل شيء مبني يدويًا بـ Tailwind.

حجم الكود: ~24 ألف سطر في `src/` (أكبرها `ArchiveView` 2006، `RequestsView` 1296، `EmployeesView` 1085، `CitizensView` 993، `RoleDashboard` 878، `SettingsView` 772، `ErpShell` 745).

## 2. التبعيات: المستخدم وغير المستخدم (فحص `import` في src/server/tools/tests/windows)

| الحالة | المكتبات |
|---|---|
| مستخدمة في الواجهة | react, react-dom, lucide-react (52 ملف), recharts (3 ملفات), xlsx (3), qrcode (4), docx (1), pptx-preview (lazy), pdfjs-dist (lazy), vite-plugin-pwa, tailwindcss + @tailwindcss/vite, @vitejs/plugin-react |
| مستخدمة في الخادم فقط | express, ws, pg, drizzle-orm, zod (2 ملف خادم فقط), pdf-lib + @pdf-lib/fontkit, jszip, mammoth, mailparser, @kenjiuno/msgreader, word-extractor, tesseract.js + بيانات اللغة, @napi-rs/canvas, dotenv |
| أدوات بناء/اختبار مستخدمة | tsx, esbuild (installer + اختبارات), playwright-core, typescript, pptxgenjs (سكربتات) |
| **مُعلنة في package.json بلا أي import** | `motion`, `clsx`, `tailwind-merge`, `@google/genai`, `firebase-admin`, `@firebase/eslint-plugin-security-rules`, `pdfkit` (+`@types/pdfkit`), `eslint` (لا ملف إعداد), `autoprefixer` (Tailwind 4 لا يحتاجه), `vitest` (الاختبارات سكربتات e2e، لا vitest), `@rolldown/pluginutils` |

ملاحظات:
- **`motion` و`clsx` و`tailwind-merge` مثبّتة أصلًا بلا استخدام** — أي أن جزءًا مما تحتاجه أنماط shadcn/Motion موجود دون إضافة شيء.
- **`@google/genai` و`firebase-admin`** SDKs سحابية غير مستخدمة. بقاؤها يوسّع سطح الهجوم وإمكانية إرسال بيانات خارجية بالخطأ؛ يُوصى بإزالتها في خطوة منفصلة مُعتمدة (بعد التأكد أن `windows/build-*.sh` لا يعتمد عليها).
- `zod` مثبّت (v4) ولم يُستخدم في الواجهة بعد.
- أي إزالة تبعية = تغيير مستقل يحتاج موافقتك؛ لم أُجرِ أيًا منها.

## 3. أبعاد الواجهة (قياسات من الكود)

| المقياس | القيمة | الدلالة |
|---|---|---|
| نوافذ حوارية يدوية (`fixed inset-0`) | **34** | فقط 3 `role="dialog"` و1 `aria-modal` ← لا حبس تركيز (focus trap) في معظمها |
| جداول `<table>` | 38 في 21 ملفًا | فرز/بحث/ترقيم مكتوب يدويًا في كل شاشة (`.slice(` 68 موضعًا) |
| نماذج | 21 `<form>` · 246 `<input>` · 104 `<select>` | حالة النماذج في 542 `useState` ← إعادة رسم عند كل ضغطة مفتاح في الشاشات الكبيرة |
| ألوان hex صلبة في TSX | **505** (`#0F2C59` ×401، `#C5A253` ×77) | لا tokens؛ تغيير الهوية يعني تعديل مئات الأماكن |
| الوضع الداكن | ~100 سطر CSS في `index.css` تُعيد تعريف أسماء فئات Tailwind (`.bg-white`, `.text-[#0F2C59]`…) + 5 استخدامات `dark:` فقط | يعمل ومختبر (`pw-theme.mjs`) لكنه هش: أي فئة لون جديدة تحتاج استثناءً يدويًا |
| أنظمة CSS موازية | Tailwind + `c360.css` (`.c3-*` بـ `data-theme` خاص) + `dms.css` + `search.css` (`gs-*`) + 211 `style={{}}` | 4 لغات تصميم مختلفة؛ شاشات Citizen360/النظام/الأرشيف الذكي تبدو مختلفة عن بقية النظام |
| اتجاه RTL | الصفحة كلها `dir=rtl`؛ 25 `ml/mr/pl/pr` + 21 `left/right` + 53 `text-left/right` مقابل 4 فقط خصائص منطقية | يحتاج تدقيقًا (بعضها مقصود كموضع التوست) |
| تحسين الأداء في React | `memo()` = 0 · `useDeferredValue/startTransition` = 0 · `useMemo` 72 | لا تحسين لقوائم كبيرة |
| إتاحة | `aria-label` 170 · `role=` 29 · `focus-visible` مرة واحدة (بحث) · `prefers-reduced-motion` مرة واحدة (c360) | تغطية جزئية وغير موحّدة |
| طلبات خارجية من الواجهة | لا شيء (روابط `wa.me` و`chat.whatsapp.com` تُفتح بنقر المستخدم فقط) | سليم لحماية البيانات |

## 4. خط الأساس لحجم الحزمة (`vite build`)

| الملف | min | gzip |
|---|---|---|
| `index-*.js` (الحزمة الرئيسية، تُحمَّل عند الدخول) | **1,768 kB** | **518 kB** |
| `pptx-preview` (lazy، عند معاينة PPTX فقط) | 1,322 kB | 417 kB |
| `ArchiveHub` (lazy) | 158 kB | 40 kB |
| `SettingsView` / `SystemCenter` / `DirectoryView` (lazy) | 67 / 47 / 36 kB | 16 / 13 / 9 kB |
| CSS الرئيسي | 67.6 kB | 13.5 kB |
| PWA precache | 45 ملفًا = 4.6 MiB | — |

سبب ضخامة الحزمة الرئيسية: تُستورد بشكل **eager** كل من `xlsx` + `docx` (عبر `utils/formatters.ts`)، و`recharts` (لوحات التحكم)، و`qrcode`، وشاشات المواطنين والطلبات والدردشة (غير مقسّمة). تحذير Vite نفسه: `lib/api.ts` مستورد ديناميكيًا واستاتيكيًا معًا (لا فائدة من الديناميكي).

فرص التخفيف الواضحة قبل أي تجميل: lazy لـ`xlsx/docx` (عند التصدير فقط) و`qrcode` و`recharts` (مع skeleton) وشاشتي المواطنين والطلبات.

## 5. أصول قابلة لإعادة الاستخدام (لا حاجة لتبعيات جديدة)

| الأصل | الموقع | يُبنى عليه |
|---|---|---|
| مزوّد السمة + زر التبديل (محفوظ في `poms_theme`) | `context/ThemeContext.tsx` | يبقى كما هو؛ نضيف tokens تحته |
| Toast (تنبيهات) | `context/ToastContext.tsx` | يبقى، يُعاد تلوينه بالـtokens |
| `Shell` / `Tabs` / `Drawer` / `useLoad` / `useNotify` | `components/c360/ui.tsx` | نواة `PageShell` / `Tabs` / `Drawer` الموحّدة |
| `StatusTag` | `components/common/StatusTag.tsx` | أساس `Badge` الموحّد (يحتاج قاموس حالات بدل `switch`) |
| `DateInputDMY` · `DistrictSelect` | `components/common` | حقول نموذج جاهزة |
| `DocumentScanInput` · `IdCardCaptureInput` · `ImportDialog` · `AttachmentPreviewModal` | `components/common`, `archive/smart` | أساس `FileDropzone` الموحّد (يحمل منطق الماسح/الكاميرا الخاص بنا) |
| `ErrorBoundary` · `ConnectionBadge` · `OfflineIndicator` | `common`, `system` | تبقى |
| `GlobalSearch` (Ctrl+K، `/api/search`) | `components/search` | يبقى؛ شاشة البحث تُجمَّل فقط |
| طباعة: `.print-sheet` + `@media print` (يبقى أبيض في الداكن) | `index.css`, `LetterBuilderView` | **لا يُمس منطقه**؛ يُرث فقط الإطار المحيط |
| lucide-react (52 ملفًا، tree-shaken) | — | أيقونات النظام الوحيدة |
| recharts + تجاوزات الداكن | `dashboards/*`, `DmsDashboard` | `ChartCard` موحّد |

## 6. أمور وجدتها وتحتاج تحققًا في مرحلة التنفيذ (لا مشاكل مؤكدة)
- `ErpShell.tsx` يحتوي بحثًا قديمًا في الذاكرة (`omniQuery` / `globalResults`) بجانب `GlobalSearch` الجديد؛ يبدو شيفرة ميتة (يتحقق منها ويُحذف فقط ضمن تنظيف مُعتمد).
- `usePomsData` يحمّل قوائم كاملة (مواطنون/طلبات/أرشيف…) في الذاكرة؛ الأداء مع آلاف السجلات يحتاج قياسًا فعليًا على بيانات اصطناعية كبيرة قبل قرار الترقيم من الخادم (خارج نطاق الواجهة — يُسجَّل كتوصية فقط).
- معاينة 3100 تعمل على 4.1.0-trial.1 القديم؛ المعاينة الشاملة ستعمل من فرع الواجهة على منفذ منفصل.
