// Home screen rules (V4.3 phase D), pure: which home each role gets, the ONE main action, what «ما ينتظرني» lists, plain Arabic times. No server, no browser.
import { ago, firstName, greetingFor, homeActions, homeProfile, waitingLines, waitingTarget, type HomeSummary } from '../../src/lib/homeModel.ts';
import { ALL_PERMISSION_KEYS, ROLE_DEFAULT_PERMS, type EmployeeRole } from '../../server/rbac.ts';
let pass = 0; let fail = 0; const check = (n: string, c: boolean, d: unknown = '') => { if (c) pass++; else fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const hasFor = (role: EmployeeRole) => { const set = new Set(role === 'super_admin' ? ALL_PERMISSION_KEYS : ROLE_DEFAULT_PERMS[role]); return (p: string) => set.has(p); };

check('every role maps to one of four homes', homeProfile('office_owner') === 'owner' && homeProfile('super_admin') === 'secretary_general' && homeProfile('secretary_general') === 'secretary_general' && homeProfile('secretariat_leader') === 'leader'
  && ['employee', 'reception', 'followup', 'printing', 'member', undefined].every((r) => homeProfile(r) === 'employee'));
for (const role of ['super_admin', 'office_owner', 'secretary_general', 'secretariat_leader', 'employee', 'reception', 'followup', 'printing', 'member'] as EmployeeRole[]) {
  for (const waiting of [0, 3]) {
    const { primary, secondary } = homeActions(homeProfile(role), hasFor(role), waiting); const all = [primary, ...secondary].filter(Boolean);
    check(`${role} (waiting ${waiting}): one main action at most, no repeated action, at most three buttons`, all.length <= 3 && new Set(all.map((a) => a!.kind)).size === all.length && (primary ? !secondary.some((s) => s.kind === primary.kind) : secondary.length === 0));
    check(`${role} (waiting ${waiting}): every offered action is one the account may use`, all.every((a) => (a!.kind === 'new-incoming' || a!.kind === 'new-outgoing' ? hasFor(role)('requests.create') : a!.kind === 'reports' ? hasFor(role)('reports.view') : a!.kind === 'incoming' || a!.kind === 'archive' ? hasFor(role)('archive.view') : a!.kind === 'find-citizen' ? hasFor(role)('c360.view') || hasFor(role)('citizens.view') : waiting > 0)));
  }
}
const first = (role: EmployeeRole, w = 0) => homeActions(homeProfile(role), hasFor(role), w).primary?.label;
check('employee and reception: the main button is «ملف وارد جديد»', first('employee') === 'ملف وارد جديد' && first('reception') === 'ملف وارد جديد');
check('secretary general: main button «ملف صادر جديد»; leader: «ملف وارد جديد»', first('secretary_general') === 'ملف صادر جديد' && first('secretariat_leader') === 'ملف وارد جديد');
check('owner (cannot create files): «ما ينتظر قراري» when something waits, otherwise «افتح التقارير»', first('office_owner', 2) === 'ما ينتظر قراري' && first('office_owner', 0) === 'افتح التقارير');
check('«ما ينتظر قراري» never appears when nothing waits', ![...Object.keys(ROLE_DEFAULT_PERMS), 'super_admin'].some((r) => { const a = homeActions(homeProfile(r), hasFor(r as EmployeeRole), 0); return [a.primary, ...a.secondary].some((x) => x?.kind === 'waiting'); }));
check('a limited account (no permissions) gets no button at all, not a broken one', (() => { const a = homeActions('employee', () => false, 0); return a.primary === null && a.secondary.length === 0; })());

const w: HomeSummary['waiting'] = { assigned: 2, toApprove: 0, citizensReview: 5, missionsDecision: 1, tasks: 0, total: 8 };
const lines = waitingLines(w);
check('only lines with something in them are listed, in a fixed order', lines.map((l) => l.key).join() === 'assigned,missionsDecision,citizensReview', lines);
check('«ما ينتظر قراري» opens the first listed line', waitingTarget(w) === 'requests' && waitingTarget({ missionsDecision: 1, total: 1 }) === 'missions' && waitingTarget({ total: 0 }) === 'requests');
check('an empty waiting answer lists nothing', waitingLines({ total: 0 }).length === 0);
check('greetings follow the hour', greetingFor(8) === 'صباح الخير' && greetingFor(14) === 'مساء الخير' && greetingFor(21) === 'مساء النور' && greetingFor(3) === 'مساء النور');
check('the hello uses the first two words of the name', firstName('  محمد   علي حسن كليب ') === 'محمد علي' && firstName('أحمد') === 'أحمد');
const now = Date.parse('2026-12-14T12:00:00Z'); const at = (s: number) => new Date(now - s * 1000).toISOString();
check('times are said in plain Arabic', ago(at(10), now, 'ar-EG-u-nu-latn') === 'الآن' && /5/.test(ago(at(300), now, 'ar-EG-u-nu-latn')) && /دقائق|دقيقة/.test(ago(at(300), now, 'ar-EG-u-nu-latn')) && /ساع/.test(ago(at(7300), now, 'ar-EG-u-nu-latn')), [ago(at(300), now, 'ar-EG-u-nu-latn'), ago(at(7300), now, 'ar-EG-u-nu-latn')]);
check('Arabic-Indic digits when the account chose them', /[٠-٩]/.test(ago(at(300), now, 'ar-EG')) && !/[0-9]/.test(ago(at(300), now, 'ar-EG')), ago(at(300), now, 'ar-EG'));
check('a bad date gives an empty string, never «NaN»', ago('x', now, 'ar-EG') === '');
console.log(`${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
