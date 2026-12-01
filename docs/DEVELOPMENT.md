# بيئة التطوير والإصدار — POMS Enterprise

## الفصل بين الأنظمة
| | المستقر (الحي) | التطوير |
|---|---|---|
| المجلد | `~/Desktop/POMS-WINDOWS-INSTALLER/app-payload` (فرع `main`) | `~/POMS-Dev/develop` (فرع `develop`) |
| المنفذ | 3000 | 3100 (وأي worktree إضافي 3101، 3102…) |
| قاعدة البيانات | PostgreSQL على 5432 | عنقود PostgreSQL مستقل على 55433 باسم `poms_dev` |
| التخزين | مجلد المكتب الحقيقي | `~/POMS-Dev/storage/<اسم>` |
| الأسرار | `.env` الحقيقي | تتولد في `~/POMS-Dev/.dev-secrets` (خارج Git) |

السكريبتات ترفض العمل على المنفذ 3000 أو قاعدة 5432.

## الأوامر اليومية
```bash
tools/dev/dev-db.sh start            # قاعدة التطوير + الترحيلات (reset لتصفيرها: قاعدة التطوير فقط)
tools/dev/dev-run.sh                 # يشغّل هذا المجلد على http://localhost:3100
tools/dev/new-feature.sh claude اسم  # worktree وفرع feature/اسم من develop (أو codex)
tools/dev/check.sh                   # lint + build + 160 اختبار على قاعدة مؤقتة
tools/dev/merge-feature.sh feature/اسم   # يدمج في develop فقط لو الفحص نجح، ثم يرفع
```
مرة واحدة لكل clone: `git config core.hooksPath .githooks` (يمنع رفع الأسرار والملفات الحساسة).

## Claude وCodex بدون تعارض
- كل وكيل له worktree وفرع خاص (`~/POMS-Dev/wt/<agent>-<feature>`) ومنفذ خاص. لا أحد يعدّل في مجلد الآخر ولا في `app-payload`.
- قبل البدء: اقرأ `COORDINATION.md` وسجّل صف claim (الوكيل، الفرع، الملفات، الهدف). احذف صفك بعد الدمج.
- ملف مشترك مثل `server/app.ts` أو `src/db/schema.ts`: لو وكيل آخر عنده claim عليه، اطلب منه في «Requests» بدل التعديل.
- ترحيلات `drizzle/`: رقم واحد لكل فرع في الوقت نفسه، سجّل الرقم في COORDINATION.md قبل إنشائه.

## الإصدار وتحديث ويندوز
```bash
tools/dev/release.sh 4.2.0 --dry-run   # يجرّب الدمج develop→main والفحص بدون أي تغيير
tools/dev/release.sh 4.2.0             # دمج + فحص + tag + بناء المثبّت في ~/POMS-Releases/v4.2.0 (محلي)
tools/dev/release.sh 4.2.0 --push      # يرفع main والـtag إلى GitHub الخاص
```
الإصدار يتم في worktree مؤقت، فلا يلمس المجلد الحي ولا يوقف النظام.

**المثبّت يحفظ البيانات:** بيانات المستخدمين في `C:\POMS-Data` منفصلة عن البرنامج، والتحديث = تشغيل المثبّت الأحدث على نفس الجهاز (أثبت اختبار ويندوز الحقيقي أن الترقية لا تحذف البيانات).

**تحديث النظام الحي على هذا الجهاز (يدوي، بموافقة صريحة):**
1. نسخة احتياطية: `pg_dump` للقاعدة الحية + نسخة من مجلد المكتب.
2. موافقة المدير على وقت التوقف القصير.
3. `git -C app-payload pull --ff-only` ثم `npx tsx scripts/migrate.ts` على القاعدة الحية ثم إعادة تشغيل خادم 3000.
4. لو فشل شيء: ارجع للنسخة الاحتياطية و`git checkout` للـtag السابق.

## ما لا يغطيه هذا الإعداد
- حماية الفروع على GitHub (Branch protection) تحتاج خطة مدفوعة للمستودعات الخاصة، لذلك الحماية هنا بالسكريبتات والـhook فقط.

## المتصفح المعتمد: Google Chrome
Chrome هو المتصفح الرسمي لـPOMS: اختبارات الواجهة بـPlaywright (`channel: "chrome"`) في `tests/e2e/pw-archive.mjs`، ومعاينة التطوير تُفتح بـChrome (`tools/dev/preview.sh`)، واختصارات مثبّت ويندوز المستقبلية تستخدم `chrome.exe --app=` (تعديل `windows/installer/poms-setup.nsi` جاهز، **لم يُبنَ المثبّت**). عند غياب Chrome تظهر رسالة واضحة ويعمل المتصفح الافتراضي، ولا يُمنع أي متصفح آخر يدوياً. لا يُفتح Edge تلقائياً.

## أدوات المطوّر (Claude / Codex)
| الأداة | الوظيفة |
|---|---|
| `tools/dev/status.sh` | حالة الفروع والمنافذ وقاعدة التطوير وآخر فحص |
| `tools/dev/test.sh quick\|archive\|completion\|bundle\|full` | الاختبارات المناسبة للمرحلة |
| `tools/dev/sync.sh "رسالة"` | commit + push للفرع الحالي (ليس main، بدون force) |
| `tools/dev/preview.sh [port]` | معاينة التطوير في Chrome |
| `tools/dev/psql-ro.sh "select ..."` | قراءة فقط من قاعدة **التطوير** (دور `poms_ro`) |
| `node tools/dev/gen-map.mjs` | يحدّث `docs/PROJECT-MAP.md` |
| `tools/claude-plugin/poms` | إضافة Claude المحلية: `/poms:status develop test fix security preview review optimize sync release auto` |
| `tools/auto/auto.sh` | مدير المهام التلقائي (انظر أدناه) |

تثبيت إضافة POMS في Claude Code: `claude --plugin-dir tools/claude-plugin/poms` (جلسة واحدة)، أو دائماً: `/plugin marketplace add ~/POMS-Dev/develop/tools/claude-plugin` ثم `/plugin install poms@poms-local`.
لا يوجد خادم MCP لـPostgreSQL لأن الخادم الرسمي مؤرشف وغير مدعوم؛ استخدم `psql-ro.sh`.

## التطوير التلقائي (tools/auto)
`tools/auto/tasks.json` قائمة المهام المعتمدة (`approved: true` فقط تُنفَّذ). لكل مهمة فرع وworktree مستقلان، محاولات محدودة، مهلة، وميزانية (عدد استدعاءات الوكيل، توكن إن أبلغ المنفّذ `TOKENS_USED=n`، وقت كلي). بعد النجاح: فحص ثم commit ثم `merge-feature.sh` (يدمج في develop فقط). الفحص كامل دائماً إلا لتغييرات `docs/` و`*.md` فقط.
```bash
tools/auto/auto.sh start      # تشغيل في الخلفية
tools/auto/auto.sh status     # الحالة والميزانية
tools/auto/auto.sh pause      # إيقاف مؤقت (resume للاستئناف)
tools/auto/auto.sh stop       # إيقاف (أو: touch ~/POMS-Dev/auto/STOP)
tools/auto/auto.sh resume     # استكمال من آخر نقطة بعد انقطاع الجلسة
tools/auto/auto.sh report <id>
```
المنفّذ للمهام النصية يُضبط في `executor.cmd` (مثلاً `claude -p ... ` أو `codex exec`)؛ المهام ذات `steps` تُنفّذ أوامر shell محددة. الإيقاف التلقائي: ملف STOP، تجاوز الميزانية، فشلان متتاليان، نص يشبه سراً، ملفات محظورة أو خارج نطاق المهمة، حذف كثير. لا يلمس `main` ولا النظام الحي ولا يبني إصداراً. التنسيق بين الوكلاء: `tools/auto/claims.mjs claim|list|release` (سجل `~/POMS-Dev/claims.json`) إضافة إلى `COORDINATION.md`.
