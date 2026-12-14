# إشعارات المكوّنات الخارجية / Third-party notices — مسودة للمراجعة (DRAFT)

> مسودة أُعدّت بفحص آلي لـ `package.json` و`node_modules` (الإنتاج: 655 حزمة بعد حذف التبعيات غير المستخدمة، المرحلة 8) ولملفات المشروع. **لا تُعتمد قبل مراجعة المالك**، ولا تُعدّ استشارة قانونية.
> القائمة الكاملة لكل حزمة (الاسم/الترخيص/المستودع): `docs/legal/third-party-packages.csv`.

## 1) ملخص التراخيص (شجرة الإنتاج الكاملة، 655 حزمة)
MIT 539 · ISC 39 · Apache-2.0 25 · BSD-2-Clause 16 · BSD-3-Clause 11 · BlueOak-1.0.0 9 · 0BSD 5 · MPL-2.0 3 · وأخرى (انظر 3). كلها تراخيص متساهلة تسمح بالاستخدام ضمن برنامج مغلق **بشرط إبقاء إشعار حقوق النشر ونص الترخيص** عند التوزيع (MIT/BSD/ISC) وإشعار NOTICE عند وجوده (Apache-2.0).

## 2) المكوّنات المباشرة (dependencies في package.json)
| الحزمة | الإصدار | الترخيص |
|---|---|---|
| @kenjiuno/msgreader | 1.29.0 | Apache-2.0 |
| @napi-rs/canvas | 1.2.1 | MIT |
| @pdf-lib/fontkit | 1.1.1 | MIT |
| @rolldown/pluginutils | 1.1.1 | MIT |
| @tailwindcss/vite | 4.3.5 | MIT |
| @tesseract.js-data/ara | 1.0.0 | MIT |
| @tesseract.js-data/eng | 1.0.0 | MIT |
| @vitejs/plugin-react | 6.3.0 | MIT |
| clsx | 2.1.1 | MIT |
| docx | 9.16.1 | MIT |
| dotenv | 17.4.2 | BSD-2-Clause |
| drizzle-kit | 0.31.11 | MIT |
| drizzle-orm | 0.45.4 | Apache-2.0 |
| express | 4.22.3 | MIT |
| jszip | 3.10.2 | (MIT OR GPL-3.0-or-later) |
| lucide-react | 0.546.0 | ISC |
| mailparser | 3.15.1 | MIT |
| mammoth | 1.13.0 | BSD-2-Clause |
| pdf-lib | 1.17.1 | MIT |
| pdfjs-dist | 6.5.438 | Apache-2.0 |
| pg | 8.23.1 | MIT |
| pptx-preview | 1.0.7 | ISC |
| qrcode | 1.5.4 | MIT |
| react | 19.3.1 | MIT |
| react-dom | 19.3.1 | MIT |
| recharts | 3.11.1 | MIT |
| tailwind-merge | 3.7.1 | MIT |
| tesseract.js | 7.0.0 | Apache-2.0 |
| tsx | 4.23.15 | MIT |
| utif | 3.1.0 | MIT |
| vite | 8.4.0 | MIT |
| vite-plugin-pwa | 2.0.0 | MIT |
| word-extractor | 1.0.4 | MIT |
| ws | 8.23.0 | MIT |
| xlsx (SheetJS) | 0.20.3 (vendored, see vendor/README.md) | Apache-2.0 |
| zod | 4.6.7 | MIT |

(حزم `@types/*` للتطوير فقط وغير مدرجة.) حُذفت في المرحلة 8 التبعيات غير المستخدمة (`firebase-admin`، `@google/genai`، `@firebase/eslint-plugin-security-rules`، `pdfkit` و`@types/pdfkit`، `vitest`، `eslint`، `autoprefixer`، `motion`) بعد التحقق من أنها غير مستعملة في التشغيل أو البناء أو الاختبارات (انظر `docs/ui/28-PHASE8-FINAL-REPORT.md`). القائمة تُولَّد آليًا: `node tools/legal/license-inventory.mjs`.

## 3) تراخيص تتطلب انتباهًا
| المكوّن | الترخيص | الملاحظة / المقترح |
|---|---|---|
| jszip 3.10.2 | (MIT OR GPL-3.0-or-later) | ترخيص مزدوج: **نختار MIT** — يُذكر ذلك صراحة عند التوزيع. |
| @zone-eu/mailsplit | (MIT OR EUPL-1.1+) | مزدوج: نختار MIT. |
| pako 1.0.11 | MIT AND Zlib | الاثنان متساهلان؛ يُحفظ إشعار zlib. |
| lightningcss (+ lightningcss-linux-x64-gnu) | **MPL-2.0** | أداة بناء (تأتي مع Tailwind) وليست مضمّنة في كود التشغيل؛ MPL ضعيف الـcopyleft على ملفات المكوّن نفسه فقط. إن شُحنت ثنائياته مع المثبّت فيجب إتاحة مصدره وإبقاء نص MPL. يُراجع قبل أي إصدار. |
| caniuse-lite | CC-BY-4.0 | بيانات للبناء؛ يلزم الإسناد (Attribution) إن شُحنت. |
| duck 0.1.12 | "BSD" (غير محدّد النسخة) | تبعية غير مباشرة؛ يُراجع نص الرخصة يدويًا. |
| victory-vendor | MIT AND ISC AND BSD-3-Clause | تبعية لـrecharts؛ تُحفظ إشعارات d3 المضمّنة. |
| type-fest 0.16.0 | (MIT OR CC0-1.0) | اختيار MIT. |

لا يوجد ترخيص GPL/AGPL/LGPL **ملزِم** في شجرة الإنتاج بعد اختيار الجانب المتساهل من التراخيص المزدوجة.

## 4) خطوط وأصول مضمّنة
- **Cairo** و**IBM Plex Mono** (`public/fonts`): SIL Open Font License 1.1 — نصا الترخيص موجودان في `LICENSE-Cairo-OFL.txt` و`LICENSE-IBM-Plex-OFL.txt`؛ يجب شحنهما مع أي توزيع ولا يُباع الخط منفردًا.
- **lucide-react** (أيقونات): ISC. **Recharts/D3**: MIT/ISC/BSD.
- **tesseract.js** (Apache-2.0) وبيانات اللغة `@tesseract.js-data/ara|eng` (MIT/Apache حسب الحزمة): تُراجع نصوص بيانات اللغة المحمّلة قبل الشحن.

## 5) محرك البحث الصوتي (غير مضمّن في المستودع)
- **whisper.cpp** (MIT) ونماذج **GGML** المشتقة من **OpenAI Whisper** (MIT): تُنزَّل عند التثبيت بقرار المستخدم (`tools/voice/install.sh`)، ولا تُشحن داخل المستودع. عند ضمّها في مثبّت Windows يجب إرفاق نصوص MIT وإشعارات حقوق صانعيها.

## 6) أصول تحتاج إقرارًا قبل الاعتماد
| الملف | الملاحظة |
|---|---|
| `public/assets/aistudio/Gemini_Generated_Image_…jpeg` | صورة **مولّدة بأداة ذكاء اصطناعي** (اسم الملف يدل على ذلك) وتظهر في ورقة الخطاب. تأكّد من شروط استخدام الأداة وحقوق النشر عليها، ومن أن صورة الشخص المعروضة مرخّصة/مأذون بها. |
| `public/assets/aistudio/portrait-440.webp`, `emblem-160.webp` | صورة النائب وشعاره: الحقوق لأصحابها؛ يلزم إذنهم الكتابي للتوزيع خارج مكتبه. |
| `public/assets/aistudio/Screenshot_________________Chrome_97ed1d9d.jpg` (150,399 بايت) | لقطة شاشة هاتف شخصي لصفحة خطأ (تُظهر أيقونات تطبيقات الجهاز). تأكدتُ أنها غير مستخدمة في الكود أو الاختبارات أو الإعدادات، **فحُذفت من النسخة الحالية** (6 ديسمبر 2026). **ما زالت موجودة في تاريخ Git** (في الـcommit الأساسي `a680b48` الموجود على كل الفروع، ومنها المرفوع)؛ حذفها من التاريخ يحتاج إعادة كتابة تاريخ وموافقتك الصريحة. |
| `src/assets/images/office_portal_banner_960.webp` (المستعمل في شاشة الدخول) وأصلاه `office_portal_banner_*.jpg` و`parliament_emblem_*.jpg` (1.4 MB، **غير مستعملين في الكود**) | مصدر الصور وحق استخدامها غير موثّق (الأسماء بطابع زمني تدل على أداة توليد/تنزيل). الأصلان غير مستعملين: حذفهما قرار المالك (يبقيان في تاريخ Git على أي حال). |
| `public/pwa-*.png`, `apple-touch-icon.png`, `app-icon.ico`, `favicon-64x64.png`, `icon.svg` | أيقونات التطبيق: وثّق من صمّمها (المالك أم أداة)؛ إن كانت مولّدة بأداة فتحقق من شروطها. |
| `server/dms/fonts/DejaVuSans.ttf` (759 KB) | **خط DejaVu** (رخصة Bitstream Vera + نطاق عام للتعديلات): يُستعمل لتوليد PDF قابل للبحث في الأرشيف (`server/dms/pdfocr.ts`). **لم يكن مذكورًا في هذا الملف** — يلزم شحن نص رخصته مع أي توزيع (أضيف هنا في المرحلة 8). |

## 7) المطلوب قبل اعتماد الترخيص النهائي
1. تأكيد صيغة `LICENSE` والبنود الثلاثة المفتوحة فيه (الاستخدام التجريبي، القانون الحاكم، جهة الاتصال).
2. توليد حزمة إشعارات كاملة بنصوص التراخيص (من `node_modules/*/LICENSE`) عند بناء أي مثبّت، وإرفاقها بالتوزيع.
3. مراجعة بند MPL-2.0 وCC-BY-4.0 وduck وخطوط OFL حسب ما يُشحن فعلًا.
4. إقرار الأصول في البند 6.

## POMS Monitor publisher (T06)
| الحزمة | الإصدار | الترخيص | ملاحظة |
|---|---|---|---|
| panva/hpke (HPKE RFC 9180) | 1.1.10 | MIT | ملف واحد مضمّن في `vendor/monitor/hpke-1.1.10.js` ببصمة SHA-256 مثبّتة، نصه في `vendor/monitor/hpke-1.1.10.LICENSE.md` |
| @tiptap/* و prosemirror-* (محرر صفحة الطباعة A4) | 3.35.2 / ProseMirror (انظر `vendor/tiptap/LICENSES.md`) | MIT | ملف واحد مضمّن في `vendor/tiptap/poms-editor-3.35.2.js` ببصمة SHA-256 مثبّتة، نصوص التراخيص في `vendor/tiptap/LICENSES.md` |
| Cairo (خط، ملفات woff2 تُستعمل أيضًا في PDF الطباعة) و DejaVu Sans | كما في `public/fonts` | OFL / Bitstream Vera | `server/dms/fonts/`, `public/fonts/` (نص الترخيص بجانب الخطوط) |
| @noble/ed25519 (نسخة مرجعية للمستهلك، للاختبار فقط) | كما في المستهلك | MIT | في `tests/monitor-consumer-ref/` ولا تُشحن مع البرنامج |
