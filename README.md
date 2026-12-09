> **POMS-V4-STABLE — أرشيف مصدر مجمَّد ومتحقَّق منه. `main` = الإصدار `4.2.0-rc.1`؛ الفرع `release/4.2.0-rc.2` = المرشّح الثاني بإغلاق موانع الإنتاج ([تقرير rc.2](docs/RC2-REPORT-AR.md)). كلاهما مرشّح للتجربة على Windows، لم يُعتمد للإنتاج.**
> اقرأ [`STABLE.md`](STABLE.md) (الالتزام الذي بُني منه المثبّت، البصمات، ما تحقّقنا منه وما لم نتحقق) و[`CLAUDE.md`](CLAUDE.md) (المعمارية والبناء والصيانة) و[`docs/DISASTER-RECOVERY-AR.md`](docs/DISASTER-RECOVERY-AR.md) (الاستعادة عند فقدان الجهاز). لا تعدّل `main` هنا: العمل الجديد في مستودع التطوير `POMS-Enterprise`. الأقسام التالية هي README المشروع الأصلي كما كان.

# POMS Enterprise — نظام إدارة مكتب النائب محمد كليب

React 19 + Vite + Tailwind (واجهة) · Express + WebSocket (خادم) · PostgreSQL + Drizzle (قاعدة بيانات).
تطوير وتنفيذ: عبده بدران.

> المستودع **خاص** ولا يحتوي على أي بيانات تشغيلية: لا `.env`، لا قواعد بيانات، لا مستندات مواطنين، لا نسخ احتياطية، لا ملفات EXE.

## 1) تنزيل المشروع وتشغيل بيئة تطوير مستقلة
> **الدليل الكامل بالعربية (Kali وWindows وWSL2، المتطلبات، الاختبارات، حدود النقل): [`docs/DEV-SETUP-AR.md`](docs/DEV-SETUP-AR.md).**
```bash
gh auth login                       # مرة واحدة على كل جهاز (المستودع خاص)
gh repo clone abdobadran11/POMS-Enterprise
cd POMS-Enterprise
git checkout feature/premium-ui     # فرع العمل الحالي (تحقق: git rev-parse HEAD origin/feature/premium-ui)
npm ci
npm run doctor                      # يفحص المتطلبات ويقول ما الناقص
```
لينكس/Kali/WSL2: `tools/dev/dev-db.sh start && tools/dev/dev-run.sh` (قاعدة مستقلة على 55433، التطبيق على http://localhost:3100، بلا `.env`).
ويندوز الأصلي أو أي جهاز فيه PostgreSQL: `npm run setup -- --create-db && npm run dev`.
أول مدير للنظام يُنشأ من شاشة الدخول (لا توجد كلمات مرور افتراضية).

## 2) الفحص والاختبار
```bash
npm run lint                        # فحص TypeScript
npm run build                       # بناء الواجهة
tools/dev/test.sh quick             # lint + RTL + تباين الألوان (ثوانٍ)
POMS_TEST_HTTPS_PORT=3445 bash tests/e2e/run-all.sh <مجلد-نتائج>   # البوابة الكاملة (~50 دقيقة؛ تحتاج PostgreSQL وpython3 وChrome، لينكس/WSL2)
```
الاختبارات تعمل على عنقود PostgreSQL مؤقت وبيانات اصطناعية، وتتجاهل أي `.env`، ولا تلمس قاعدة المكتب أبدًا.

## 3) ما الذي لا يُرفع
`.env` والنسخ الاحتياطية وقواعد البيانات ومستندات المواطنين وملفات Office/PDF والمفاتيح: كلها في `.gitignore`، وحارس الرفع `.githooks/pre-push` (فعّله: `git config core.hooksPath .githooks`) يمنعها.

## 4) بناء نسخة Windows (من Linux، بموافقة المالك فقط)
المطلوب: `makensis` و`7z` و`curl`.
```bash
cd windows
./fetch-packages.sh                 # ينزّل Node وPostgreSQL وcloudflared وVC++ وWinSW (حوالي 800 ميجا، خارج Git)
./build-installer.sh 4.1.0          # الناتج: windows/output/POMS-V4-Setup-x64.exe
```
`windows/ci-test` فيه اختبار تثبيت حقيقي على ويندوز عبر GitHub Actions (ينسخ ملف EXE إلى مستودع اختبار منفصل).
ملاحظة: روابط التنزيل في `fetch-packages.sh` لم تُجرَّب بعد، وتأكد من النسخ المطابقة لـ`build-installer.sh`.

## 5) نظام الفروع
| الفرع | الاستخدام |
|---|---|
| `main` | النسخة المستقرة فقط |
| `develop` | التطوير المستمر |
| `feature/*` | إضافات جديدة (من `develop` ثم دمج فيه) |
| `hotfix/*` | إصلاح عاجل (من `main` ثم دمج في `main` و`develop`) |

## 6) المزامنة بين الأجهزة
```bash
git pull --ff-only                  # قبل البدء
git add -A && git commit -m "وصف التعديل"
git push                            # بعد الانتهاء
```

## 7) قواعد الأمان
- لا ترفع `.env` ولا نسخ احتياطية ولا بيانات مواطنين. `.gitignore` يمنعها.
- لا تستخدم `git push --force`.
- ترحيلات قاعدة البيانات في `drizzle/` تُطبَّق على النظام الحي فقط بعد نسخة احتياطية.
