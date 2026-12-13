# استلام عمل Codex — T02/T03 (جلسة Claude، 2026-12-13)

## الحالة الفعلية (تختلف عن مقدمة المهمة)
- **T02 ليست "المهمة التالية": أنجزها Codex وقبلها المركز برمجيًا** (coordination/v4.3.0، تحديث 8، D27). المصدر المرجعي: `codex/v4.3-core` على GitHub = `ec585151831b397309d44851bf5aa534710c9e3b` (tree `218c6626…`)، CI Run 49088371317 على 22882bba ناجح (12/12). تقدم القبول البرمجي المسجل: 2/10 (T01,T02).
- **T03 (مأموريات) مفوّضة لـCodex** (تحديث 8/9 + تفويض المالك)، وCodex توقف أثناءها: ملفات غير محفوظة وغير مرفوعة في النسخة المحلية فقط.
- لا stash، لا worktrees غير ما هو معروف (`work/t01-windows-build` عند e3b1463 نظيف عدا node_modules). كل الفروع على GitHub: codex/v4.3-core أمام fix/v4.3-baseline بـ7، أمام feature/v4-correspondence-workflow بـ13، أمام rc.3 بـ25؛ لا شيء خلفها (لا تعارض).

## النسخة المحلية لدى Codex
`/home/storm/Documents/Codex/2026-12-10/new-chat/POMS-V4-STABLE` — فرع `codex/v4.3-core` HEAD محلي `7b92161` (شجرته مطابقة تمامًا لـec585151 على GitHub؛ SHA مختلف لأن الالتزامات نُقلت عبر Git API). لذلك لا يمكن الدفع من هذا الفرع المحلي مباشرة دون مطابقة/Rebase على `origin/codex/v4.3-core` (لا force push).

## حالة T03 (محدّثة بعد استلام Claude بتفويض المالك، 2026-12-13)
- المسودة (غير محفوظة وقت توقف Codex) أُكملت على `codex/v4.3-core`: إصلاح نوع TypeScript في `server/missions.ts` (`fail` صارت function declaration)، الواجهة تختار فرق توقيت القاهرة تلقائيًا وأهداف لمس 44px، اختبارات وحدة (10) + API/DB (55) + Chrome (13) + مرحلة جديدة في run-functional (خادم ثالث بقاعدته وحدّ دخوله لتجنب 429)، تعديل pw-shell (القائمة 20 بدل 19 مقصودًا)، وثائق `docs/T03-MISSIONS-AR.md` + توليد PROJECT-MAP وv5-readiness.
- نسخة Codex المحلية القديمة محفوظة كفرع `backup/codex-local-7b92161` (شجرتها مطابقة لـec585151). فرع العمل المحلي أُعيد توجيهه إلى `origin/codex/v4.3-core` (لا force، لا reset --hard) كي يمكن الدفع العادي.
- ما لم يُنجز: T04/T05 (لم تبدأ)، إشعارات الاعتماد للموظف، Windows W01–W13، Full Gate المجمعة.

## تحقق مستقل أجريته على T02 (نسخة نظيفة من ec585151 في مجلد مؤقت)
انظر التقرير النهائي للنتائج.

### النتائج (نسخة نظيفة من ec585151، قاعدة PostgreSQL 18 معزولة، بلا بيانات حقيقية)
- مرحلة static: GATE OK — type-check، activity math 12/12، vendor، runtime lock، pwsh (backup policy، keys vault)، key custody، وثائق v5-readiness مطابقة، RTL، UI tokens، فحص الأسرار.
- مرحلة functional: GATE OK — API/DB 119/119، pw-functional (Chrome) 17/17، pw-bootguard 10/10، ws-five 20/20، activity-restart 2/2. تطابق تام مع تقرير Codex، ونجح Chrome هنا (في بيئة Codex تعذر محليًا).
- مراجعة كود T02 (activity.ts / activityMath.ts / appActivity.ts): طابور واحد لكل موظف، مفتاح التبويب session:tab، union للنطاقات في DB (لا جمع مزدوج بين الأجهزة)، لا رصيد بعد إعادة التشغيل/فجوة/قفزة ساعة، تحقق من الجلسة بقفل FOR SHARE. لا عيب وظيفي وجدته. ملاحظة تنظيفية: `forgetActivitySession` مُصدَّرة وغير مستدعاة (لا أثر؛ تنتهي المدخلات بعد 60 ث وتُفلتر بالجلسات الصالحة).
- لم أنفذ stages الأخرى (security/backup/c360/...)؛ قبلها CI على 22882bba.

## الخطوة التالية المقترحة
قرار المالك/المركز: هل أكمل T03 من المسودة (مفوَّضة لـCodex على نفس الفرع)؟ لم أعدّل أي ملف في نسخة Codex ولم أنشئ commit ولم أدفع شيئًا.

## T04 (أُضيف 2026-12-13)
تفويض المالك عبر الجلسة المُطلِقة: T04 على `codex/v4.3-core` من `caf0eeb9` فوق T03 (T03 لم يعتمدها المركز بعد = مخاطرة اعتماد). التفاصيل: `docs/T04-PRESENCE-AR.md`. الملخص: شاشة «المتابعة الحية» من بيانات T02 فقط، نطاقات من الخادم (self/team/all)، دور `office_owner`، تدقيق الاطلاع، ترحيل 0021، وقصّ حقول النشاط في اللوحة التنفيذية بنفس القاعدة. لم تبدأ T05. على Codex عند عودته: قراءة T04-PRESENCE-AR وقرارات المركز المعلقة فيها.
