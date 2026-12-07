# دليل تشغيل بيئة تطوير POMS Enterprise على أي جهاز (Git Clone)

> المستودع **خاص** على GitHub (`abdobadran11/POMS-Enterprise`) والفرع الحالي للعمل `feature/premium-ui`. هذا الدليل يجهّز **بيئة تطوير مستقلة تمامًا** عن نظام المكتب الحي: قاعدة بيانات منفصلة، بيانات اصطناعية، منفذ مختلف، بلا أي كلمة مرور حقيقية. آخر تحقق من الدليل: القسم 11.

## 0) المبدأ: ما الذي يفصل التطوير عن الإنتاج؟
| | نظام المكتب الحي | بيئة التطوير (هذا الدليل) |
|---|---|---|
| المنفذ | 3000 (واللّان 3443) | 3100 (والاختبارات 32xx/3445) — **السكربتات ترفض 3000** |
| قاعدة البيانات | PostgreSQL المكتب (5432) | قاعدة اسمها ينتهي بـ`_dev`/`_test` (أو عنقود مؤقت للاختبارات 5549x) |
| البيانات | بيانات المواطنين الحقيقية | **اصطناعية فقط** (أرقام قومية/هواتف نمطية، يولّدها الاختبار ثم تُحذف) |
| الأسرار | `.env` الحقيقي للمكتب | `.env` محلي يولّده `npm run setup` بأسرار عشوائية جديدة، غير مرفوع |
| الاختبارات | — | تتجاهل أي `.env` تمامًا (`DOTENV_CONFIG_PATH=/dev/null`) وتنشئ عنقود PostgreSQL مؤقتًا |

**لا تنسخ أبدًا** `.env` أو نسخًا احتياطية أو مجلد المكتب من الجهاز الحي إلى جهاز التطوير.

## 1) المتطلبات
| المكوّن | الإصدار المطلوب | جُرّب | ملاحظة |
|---|---|---|---|
| Node.js | **22.12 أو أحدث** (LTS) | 24.22 | شرط Vite 8 |
| npm | يأتي مع Node | 12.2 | |
| Git | أي حديث | 2.53 | |
| GitHub CLI (`gh`) | اختياري لكنه الأسهل | 2.106 | لتسجيل الدخول للمستودع الخاص |
| PostgreSQL | **16 أو أحدث** مع حزمة contrib | 18.4 | الترحيلات تُنشئ الإضافتين `pg_trgm` و`fuzzystrmatch` (تأتيان مع contrib؛ تُنشأ بدور المالك دون صلاحية مدير) |
| Google Chrome | **111+** للتشغيل | 152 | الاختبارات بـChrome الرسمي لا Chromium |
| Python 3 | للاختبارات فقط | 3.13 | `test-auth.py` ونحوه |
| OpenSSL, curl, ss | للسكربتات والاختبارات (لينكس) | — | |

فحص آلي لكل ما سبق: **`npm run doctor`** (يخبرك بالناقص وبأمر تثبيته لنظامك).

## 2) الدخول إلى المستودع الخاص والتحقق منه
```bash
gh auth login                              # GitHub.com → HTTPS → متصفح (مرة واحدة على كل جهاز)
gh auth status                             # يجب أن يظهر: Logged in … وscopes تضم repo
gh repo view abdobadran11/POMS-Enterprise --json visibility,viewerPermission
#   المتوقع: "visibility":"PRIVATE" وصلاحيتك WRITE أو ADMIN
```
بدون `gh`: أنشئ Personal Access Token (صلاحية `repo`) واستعمله ككلمة مرور عند `git clone` عبر HTTPS، أو أضف مفتاح SSH إلى حسابك. **لا تكتب الرمز في أي ملف داخل المشروع.**

## 3) الاستنساخ والتحقق من تطابق الفرع
```bash
gh repo clone abdobadran11/POMS-Enterprise      # أو: git clone https://github.com/abdobadran11/POMS-Enterprise.git
cd POMS-Enterprise
git checkout feature/premium-ui
git fetch origin
git rev-parse HEAD origin/feature/premium-ui    # يجب أن يطبع الرقم نفسه مرتين
git status -sb                                  # يجب: ## feature/premium-ui...origin/feature/premium-ui  بلا (ahead/behind)
git config core.hooksPath .githooks             # حارس الرفع (يفعّله npm run setup أيضًا)
```
**على ويندوز** نفّذ قبل الاستنساخ: `git config --global core.autocrlf input` (الملف `.gitattributes` يفرض LF على سكربتات `.sh/.py/.mjs` أيضًا؛ لكن الإعداد يمنع مفاجآت داخل WSL).

## 4) المسار أ — Kali / Debian / Ubuntu / WSL2 (الموصى به، يشغّل كل شيء بما فيه الاختبارات)
```bash
sudo apt update
sudo apt install -y git curl openssl python3 postgresql postgresql-contrib   # PostgreSQL 16+؛ على Kali الحالية 18
# Node 22+ LTS: من https://nodejs.org أو nvm:  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/master/install.sh | bash ; nvm install 22
# Chrome الرسمي: نزّل google-chrome-stable_current_amd64.deb من https://www.google.com/chrome/ ثم: sudo apt install ./google-chrome-stable_current_amd64.deb
sudo systemctl disable --now postgresql   # اختياري: لا حاجة لخدمة النظام، بيئة التطوير تشغّل عنقودها الخاص
npm ci                                    # تثبيت التبعيات من package-lock.json (بدون npm install)
npm run doctor                            # فحص المتطلبات
tools/dev/dev-db.sh start                 # عنقود PostgreSQL مستقل في ~/POMS-Dev/pgdata على المنفذ 55433 + ترحيلات (أسرار عشوائية في ~/POMS-Dev خارج Git)
tools/dev/dev-run.sh                      # يشغّل المشروع على http://localhost:3100
```
- لا تحتاج `.env` في هذا المسار: السكربتات تمرّر الإعدادات صراحةً من أسرار `~/POMS-Dev/.dev-secrets` وتتجاهل `.env`.
- أول مدير للنظام يُنشأ من شاشة الدخول (لا توجد كلمات مرور افتراضية). بيانات اصطناعية للمعاينة: `tools/ui/README.md`.
- أوامر مفيدة: `tools/dev/dev-db.sh stop|status|reset` (reset يحذف قاعدة التطوير فقط)، `tools/dev/status.sh`، `tools/dev/psql-ro.sh "select …"` (قراءة فقط من قاعدة التطوير).
- لتغيير مكان البيانات: `export POMS_DEV_HOME=/مسار/آخر` قبل الأوامر.

## 5) المسار ب — Windows الأصلي (للتشغيل والتطوير؛ الاختبارات الشاملة عبر WSL2)
1. ثبّت: Node.js LTS (22+)، Git for Windows، **PostgreSQL 16+** من https://www.postgresql.org/download/windows/ (سجّل كلمة مرور مستخدم `postgres` أثناء التثبيت؛ يشمل contrib)، Google Chrome. (اختياري: GitHub CLI `winget install GitHub.cli`.)
2. في PowerShell أو Git Bash:
```powershell
gh auth login
gh repo clone abdobadran11/POMS-Enterprise
cd POMS-Enterprise
git checkout feature/premium-ui
npm ci
npm run doctor
npm run setup -- --create-db     # ينشئ .env بأسرار عشوائية + دور poms_dev وقاعدة poms_dev ويطبّق الترحيلات؛ يسألك كلمة مرور postgres (لا تُحفظ)
npm run dev                      # http://localhost:3100
```
3. بدائل: `$env:PGADMIN_PASSWORD='…'; npm run setup -- --create-db` لتمريرها دون سؤال؛ `--pg-port=5433` إن كان PostgreSQL على منفذ آخر؛ `--force` لإعادة توليد `.env` (يحفظ القديم باسم `.env.old-…`).
4. ما **يعمل** أصليًا: `npm run lint` · `npm run build` · `node tools/dev/check-ui-rtl.mjs` · `node tests/e2e/test-ui-tokens.mjs` · تشغيل التطبيق.
5. ما **لا يعمل** أصليًا: `tests/e2e/*.sh` و`tools/dev/*.sh` (bash + ثنائيات PostgreSQL في `/usr/lib/postgresql`). للاختبارات الشاملة على ويندوز: `wsl --install -d Ubuntu` ثم اتبع المسار أ **داخل WSL** وأنشئ المستودع داخل نظام ملفات WSL (`~/`) لا في `C:\`.
6. **لا تشغّل** بيئة التطوير على الجهاز الذي يعمل عليه نظام المكتب الحي إلا بمنفذ وقاعدة مختلفين (السكربتات ترفض 3000). الأفضل جهاز منفصل.

## 6) التشغيل اليومي
```bash
npm run dev                    # (المسار ب) أو tools/dev/dev-run.sh (المسار أ) — http://localhost:3100
npm run lint                   # فحص TypeScript
npm run build                  # بناء الإنتاج في dist/ (مجلد مُتجاهَل)
git pull --ff-only             # قبل البدء
git add <الملفات> && git commit -m "وصف"   # لا تضف .env ولا بيانات
git push                       # إلى feature/premium-ui فقط
```
قواعد المشروع (من `CLAUDE.md`): لا commit على `main`/`develop`، لا `git push --force`، لا دمج ولا PR دون قرار المالك، لا إصدار Windows، ولا بناء EXE دون موافقة.

## 7) الاختبارات (كلها على بيانات اصطناعية وقاعدة معزولة)
| الأمر | ما يفعله | المدة التقريبية |
|---|---|---|
| `tools/dev/test.sh quick` | فحص TypeScript + اتجاه RTL + تباين الألوان | ثوانٍ |
| `bash tests/e2e/run-archive.sh <مجلد-نتائج>` | الأرشيف الذكي والتقليدي | ~10 دقائق |
| `bash tests/e2e/run-c360.sh <مجلد>` | Citizen 360 والإتاحة والقوائم والإدارة | ~25 دقيقة |
| `POMS_TEST_HTTPS_PORT=3445 bash tests/e2e/run-all.sh <مجلد>` | **البوابة الكاملة** (38 مجموعة) | ~50 دقيقة |
- كل سكربت ينشئ **عنقود PostgreSQL مؤقتًا** (initdb في مجلد مؤقت، منفذ 5549x، كلمات مرور عشوائية) ويحذفه عند الانتهاء، ويشغّل خوادم الاختبار على 32xx، ويتجاهل `.env`.
- البيانات: مواطنون/طلبات **مولَّدة** (أرقام قومية وهواتف نمطية مثل `29001011234567` و`01012345678`، أسماء «اصطناعي»)؛ لا اتصال بأي خدمة خارجية (الاختبارات نفسها تفحص أن عدد الطلبات الخارجية صفر).
- شغّل **مجموعة واحدة في كل مرة**؛ لا تشغّل بوابتين معًا ولا تعدّل `src/` أو `server/` أثناء التشغيل. ينظّف السكربت منافذه عند الخروج؛ إن بقي خادم عالق: ابحث بـ`ss -ltnp | grep :32` واقتله **بالـPID** (لا `pkill -f`).
- **تنبيه شبكة:** بعض خوادم الاختبار تُربط على `0.0.0.0` عمدًا لاختبار الدخول عبر الشبكة المحلية (بيانات اصطناعية، تعمل دقائق). لا تشغّل البوابة الكاملة على شبكة عامة غير موثوقة (مقهى/فندق).
- اختبارات الصوت تُتخطّى تلقائيًا إن لم يوجد `~/POMS-Dev/voice/samples` (اختياري، يحتاج whisper.cpp عبر `tools/voice/install.sh`).
- القياسات والمعاينة على بيانات كبيرة اصطناعية: `tools/ui/README.md` (`make-scale-db.sh`, `preview-run.sh`, `measure-*.mjs`).

## 8) ما يمنع رفع البيانات والأسرار
- `.gitignore` يستثني: `.env*` (عدا `.env.example`)، `node_modules`، `dist`، قواعد البيانات والنسخ الاحتياطية (`*.dump`, `*.sqlite`, `*.db`, `*.sql.gz`, `backups/`, `pgdata/`…)، مجلدات التخزين (`office-storage/`, `.dev-storage/`)، ملفات المكتب والمواطنين (`*.xlsx *.docx *.pdf *.msg *.eml`…)، المفاتيح (`*.pem *.key`)، ومخرجات القياس. ملفات الترحيل `drizzle/*.sql` **غير** مستثناة.
- حارس `.githooks/pre-push` يفحص **الـcommits المرسَلة فعلًا (بما فيها الفروع الجديدة)** ويمنع الرفع إن ضمّت ملفًا حساسًا (`.env`، `.dump`، `.sqlite`، مفاتيح، مجلدات `pgdata/backups/office-storage`…) أو نصًّا يشبه مفتاحًا/رمزًا. فعّله بـ`git config core.hooksPath .githooks`.
- قبل أي رفع: `git status` ثم `git diff --cached --stat`؛ ولا تستعمل `git add -A` إن كانت في المجلد ملفات غير مفهومة.
- لفحص التاريخ كله بحثًا عن أسرار: `node tools/legal/history-scan.mjs`.

## 9) متطلبات لا يمكن نقلها تلقائيًا
| ما | لماذا | ما تفعله |
|---|---|---|
| تسجيل الدخول إلى GitHub | سر شخصي | `gh auth login` على كل جهاز |
| كلمة مرور `postgres` المحلية | يحددها المثبّت | تُدخل مرة عند `--create-db` ولا تُحفظ |
| Node/PostgreSQL/Chrome | تثبيت نظام | الأوامر في القسمين 4 و5 |
| ويندوز: الاختبارات الشاملة | سكربتات bash وثنائيات PostgreSQL لينكس | WSL2 |
| عينات الصوت وwhisper | ملفات كبيرة خارج Git | اختياري: `tools/voice/install.sh` |
| بناء مثبّت Windows | `makensis` و7z وتنزيلات ~800MB، ويحتاج موافقة المالك | غير مطلوب للتطوير |
| Tailscale/الوصول عن بُعد/التحديث الحي | حسابات وخدمات المكتب | غير مطلوبة للتطوير ولا تُختبر محليًا |
| بيانات المكتب الحقيقية | ممنوعة هنا | تُنشأ بيانات اصطناعية فقط |
| متصفح أقدم من Chrome 111 | يعتمد Tailwind v4 ميزات حديثة | ويندوز 7/8 غير مدعوم |

## 10) استكشاف الأخطاء
| العرَض | الحل |
|---|---|
| `npm ci` يفشل بخطأ إصدار Node | `node -v` يجب ≥ 22.12 |
| `PostgreSQL server binaries not found` | ثبّت `postgresql` (يضع `/usr/lib/postgresql/*/bin`) |
| `permission denied to create extension` | استعمل PostgreSQL 16+ وحزمة contrib؛ أو أنشئها كمدير: `CREATE EXTENSION pg_trgm; CREATE EXTENSION fuzzystrmatch;` في قاعدة التطوير |
| المنفذ 3100/55433 مشغول | `ss -ltnp | grep :3100` ثم أوقف العملية، أو `PORT` آخر |
| `ECONNREFUSED 5432` عند `npm run dev` | PostgreSQL لا يعمل أو `SQL_PORT` في `.env` خطأ (`npm run doctor`) |
| شاشة بيضاء في المتصفح | Chrome أقدم من 111 |
| سكربت `.sh` يفشل بـ`\r: command not found` | انتهاء أسطر CRLF: `git config core.autocrlf input` ثم أعد الاستنساخ داخل WSL |
| `push blocked, sensitive-looking files` | الحارس وجد ملفًا حساسًا: أخرجه من الـcommit (`git reset HEAD~ --soft` ثم لا تضفه)، ولا تتجاوز الحارس |

## 11) سجل التحقق من هذا الدليل
اختُبر الدليل بتاريخ 2026-12-07 على Kali (Node 24.22، PostgreSQL 18.4، Chrome 152) في **نسخة نظيفة** من الفرع وبـ`node_modules` جديد:
| الخطوة | النتيجة |
|---|---|
| `gh repo clone` للمستودع الخاص (بحسابك) | نجح في 4 ثوانٍ؛ `HEAD = origin/feature/premium-ui`؛ لا ملفات `.env`/`.dump`/`.sqlite` متتبَّعة |
| `npm ci` من الصفر | 22 ثانية |
| `npm run doctor` قبل الإعداد وبعده | يقول بالضبط الناقص (`.env`، الحارس) ثم يصير نظيفًا |
| `npm run setup -- --create-db` على PostgreSQL مؤقت (منفذ 55490) | أنشأ `.env` (صلاحية 600، بلا قيم نموذجية) والدور والقاعدة `poms_dev` وطبّق كل الترحيلات؛ `git status` فارغ (`.env` و`.dev-storage` مُتجاهَلان) |
| `npm run dev` | `/api/health` ✔، `bootstrap-status: needsSetup=true`، الصفحة الرئيسية 200 |
| `tools/dev/test.sh quick` | ناجح (68/68 تباين) |
| **اختبار العزل:** `tests/e2e/run-archive.sh` (143+33+27+34+48 فحصًا) بينما `.env` موجود ويشير إلى قاعدة «تطوير» وفيها جدول علامة | **كلها ناجحة**؛ جدول العلامة سليم، عدد الجداول 77 قبل وبعد، **صفر اتصالات** من الاختبارات بتلك القاعدة (سجل PostgreSQL)، فالاختبارات تتجاهل `.env` وتستعمل عنقودها المؤقت |
| حارس الرفع `.githooks/pre-push` (بعد تقويته ليشمل **الفروع الجديدة**، كان يتخطاها) | في مستودع تجريبي: يمنع `.dump` و`.env` ونص مفتاح خاص على فرع جديد، ويسمح بدفع عادي |
| `.gitignore` | 25 مسارًا حساسًا نموذجيًا (`.env`، قواعد، نسخ، `*.xlsx/*.pdf/*.docx`، مفاتيح، مجلدات المكتب بالعربية…) كلها مُتجاهَلة؛ ولم يُخفَ شيء مطلوب (`drizzle/*.sql`، `.env.example`، `.githooks`) |

**لم يُختبر فعليًا (لا أملك الوسيلة هنا):** (1) **ويندوز الأصلي**: كُتبت `setup-env.mjs` و`doctor.mjs` بـNode وحده (مسارات `fileURLToPath`، بلا bash) لكن لم تُشغَّل على ويندوز؛ (2) WSL2؛ (3) PostgreSQL 16/17 (جُرّب 18.4 فقط)؛ (4) توزيعات غير Debian (Fedora/Arch: ثنائيات PostgreSQL ليست في `/usr/lib/postgresql` فلن تعمل سكربتات `tools/dev` والاختبارات دون تعديل)؛ (5) جهاز بلا إنترنت (`npm ci` يحتاج السجل)؛ (6) macOS.
