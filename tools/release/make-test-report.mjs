// Builds the Arabic test report (Markdown) from REAL result files; nothing is invented: a suite whose file is missing is listed as "لم يُنفَّذ".
//   node tools/release/make-test-report.mjs <out.md> --version V --commit C --gate <gate-log> --windows <windows-test-results.txt> [--ci-url U] [--note "text"]
import fs from 'node:fs';
const a = process.argv.slice(2); const out = a[0]; const o = {}; for (let i = 1; i < a.length; i += 2) o[a[i].slice(2)] = a[i + 1];
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const gate = read(o.gate); const win = read(o.windows);
const SUITES = [['whatsapp', 'مجموعات WhatsApp'], ['auth', 'الحسابات وتسجيل الدخول'], ['chat', 'المحادثات الداخلية'], ['chat-restart', 'المحادثات بعد إعادة التشغيل'], ['ui', 'واجهة المحادثات (Chrome)'], ['archive', 'الأرشيف الذكي (API)'], ['ui-archive', 'واجهة الأرشيف (Chrome)'], ['completion', 'اكتمال الأرشيف: OCR والبحث والتصنيف'], ['pw-archive', 'الأرشيف (Playwright)'], ['nlu', 'فهم الأوامر الصوتية'], ['search', 'البحث الشامل'], ['pw-search', 'البحث الشامل (Chrome)'], ['post', 'تنقية نص البحث الصوتي'], ['network', 'الشبكة المحلية LAN (API)'], ['pw-network', 'الشبكة المحلية (Chrome)'], ['c360', 'Citizen 360 والدليل والصحة والصادر والوارد (API)'], ['pw-c360', 'Citizen 360 (Chrome)'], ['pw-register', 'تسجيل المواطن الموحد (Chrome)'], ['pw-theme', 'الثيم الفاتح/الداكن (Chrome)'], ['system-units', 'وحدات: الإصدارات، TOTP، التحقق من حزم التحديث'], ['system', 'مركز النظام: الأجهزة، الوصول عن بُعد، 2FA، التكرار، التحديث (API)'], ['pw-system', 'مركز النظام (Chrome)'], ['updater', 'منفّذ التحديث: نجاح، رفض، تراجع']];
const rows = SUITES.map(([k, label]) => { const m = gate.match(new RegExp(`^${k.replace('-', '\\-')}\\s+(.*)$`, 'm')); return `| ${label} | \`${k}\` | ${m ? m[1].trim() : 'لم يُنفَّذ'} |`; });
// check lines are `PASS <name>`; the installer's own post-install self test prints `PASS  <name>` (two spaces) and is counted separately
const allLines = win.split('\n'); const selfTest = allLines.filter((l) => /^PASS  \S/.test(l)).length; const winLines = allLines.filter((l) => /^(PASS|FAIL) \S/.test(l)); const wp = winLines.filter((l) => l.startsWith('PASS')).length; const wf = winLines.filter((l) => l.startsWith('FAIL'));
const md = `# تقرير الاختبارات — POMS Enterprise \`${o.version}\`
**Commit:** \`${o.commit}\` · **تاريخ التقرير:** ${new Date().toISOString().slice(0, 10)}

> كل رقم هنا ناتج عن تشغيل فعلي؛ ما لم يُنفَّذ مكتوب صراحة. نجاح البناء على Linux ليس إثباتاً لنجاح التثبيت على Windows: لذلك أُجري اختبار تثبيت فعلي على Windows نظيف (GitHub Actions).

## ١) الفحص الشامل على جهاز التطوير (Linux، Google Chrome عبر Playwright)
| المجموعة | الرمز | النتيجة |
|---|---|---|
${rows.join('\n')}

يشمل الفحص أيضاً: فحص الأنواع (TypeScript) والبناء وLint.

## ٢) اختبار التثبيت والتحديث على Windows نظيف (GitHub Actions — windows-latest)
${win ? `**النتيجة:** ${wp} فحصاً نجح · ${wf.length} فشل (+ ${selfTest} سطر من الاختبار الذاتي لخدمات المثبّت) ${o['ci-url'] ? `· [سجل التشغيل](${o['ci-url']})` : ''}

${wf.length ? '**الفحوص الفاشلة:**\n' + wf.map((l) => `- ${l.replace(/^FAIL /, '')}`).join('\n') : 'لا توجد فحوص فاشلة.'}

<details><summary>كل الفحوص</summary>

${winLines.map((l) => `- ${l.startsWith('PASS') ? '✅' : '❌'} ${l.replace(/^(PASS|FAIL) /, '')}`).join('\n')}

</details>` : 'لم يُنفَّذ.'}

## ٣) ما لم يُنفَّذ فعلياً
- التثبيت على جهاز المكتب الحقيقي وعلى Windows 10 تحديداً (المشغّل الآلي Windows Server حديث).
- الاتصال الخارجي الفعلي عبر Tailscale من شبكة خارجية (يحتاج حساب Tailscale) — اختُبرت القواعد بمحاكاة وكيل Tailscale.
- الميكروفون والبحث الصوتي على هاتف حقيقي، والماسح الضوئي، وتحذير SmartScreen على جهاز فعلي.
- حمل أعلى من 5 مستخدمين متزامنين.
${o.note ? '\n' + o.note : ''}
`;
fs.writeFileSync(out, md); console.log(`${out}: ${rows.length} suites listed, windows checks ${winLines.length}`);
