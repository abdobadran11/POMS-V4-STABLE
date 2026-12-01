# POMS Enterprise — نظام إدارة مكتب النائب محمد كليب

React 19 + Vite + Tailwind (واجهة) · Express + WebSocket (خادم) · PostgreSQL + Drizzle (قاعدة بيانات).
تطوير وتنفيذ: عبده بدران.

> المستودع **خاص** ولا يحتوي على أي بيانات تشغيلية: لا `.env`، لا قواعد بيانات، لا مستندات مواطنين، لا نسخ احتياطية، لا ملفات EXE.

## 1) تنزيل المشروع
```bash
gh auth login                       # مرة واحدة على كل جهاز
gh repo clone abdobadran11/POMS-Enterprise
cd POMS-Enterprise
git checkout develop
```

## 2) التشغيل للتطوير
المطلوب: Node.js 22 أو أحدث، PostgreSQL 16 أو أحدث.
```bash
npm ci
cp .env.example .env                # املأ كلمات المرور والمفاتيح بقيم عشوائية طويلة
npx tsx scripts/migrate.ts          # إنشاء/ترقية الجداول
npm run dev                         # http://localhost:3000
```
أول مدير للنظام يُنشأ من شاشة الدخول (لا توجد كلمات مرور افتراضية).

## 3) الفحص والاختبار
```bash
npm run lint                        # فحص TypeScript
npm run build                       # بناء الواجهة
bash tests/e2e/run-all.sh           # اختبارات شاملة على قاعدة مؤقتة (تحتاج PostgreSQL وpython3 وchrome)
```
الاختبارات لا تلمس قاعدة البيانات الحقيقية أبداً.

## 4) بناء نسخة Windows (من Linux)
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
