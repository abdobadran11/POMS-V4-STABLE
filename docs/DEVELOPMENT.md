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
