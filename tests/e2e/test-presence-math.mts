// T04 unit tests: status derivation from the T02 figures and the server-side visibility rule. No database, no network.
import assert from 'node:assert/strict';
import { derivePresence, firstLast, summarize, canSeePresence, presenceScope, RECENT_SECONDS, type Viewer } from '../../server/presenceMath.ts';
import { ROLE_DEFAULT_PERMS } from '../../server/rbac.ts';
let count = 0;
const test = (name: string, fn: () => void) => { fn(); count++; console.log('PASS', name); };
const now = 1_800_000_000;
const base = { liveState: 'unknown' as const, liveTabs: 0, firstSeen: null, lastSeen: null, nowSec: now };
test('a fresh tab with a recent interaction is «working», idle is «idle»', () => {
  assert.equal(derivePresence({ ...base, liveState: 'active', liveTabs: 1, firstSeen: now - 3600, lastSeen: now - 5 }), 'working');
  assert.equal(derivePresence({ ...base, liveState: 'idle', liveTabs: 2, firstSeen: now - 3600, lastSeen: now - 5 }), 'idle');
});
test('focus without a confirmed interaction is «unconfirmed», never guessed as working or idle', () => assert.equal(derivePresence({ ...base, liveTabs: 1 }), 'unconfirmed'));
test('right after a restart or one missed sample (last observed second within 90 s) it is «unconfirmed», not «left»', () => {
  assert.equal(derivePresence({ ...base, firstSeen: now - 600, lastSeen: now - 30 }), 'unconfirmed');
  assert.equal(derivePresence({ ...base, firstSeen: now - 600, lastSeen: now - RECENT_SECONDS }), 'unconfirmed');
  assert.equal(derivePresence({ ...base, firstSeen: now - 600, lastSeen: now - RECENT_SECONDS - 1 }), 'left');
});
test('seen earlier today but nothing live: «left»; never seen today: «absent»', () => {
  assert.equal(derivePresence({ ...base, firstSeen: now - 7200, lastSeen: now - 3600 }), 'left');
  assert.equal(derivePresence(base), 'absent');
});
test('first and last observed second come from the union of active and idle spans; malformed spans are ignored', () => {
  assert.deepEqual(firstLast([[100, 200], [150, 400]], [[50, 90], [500, 600]]), { firstSeen: 50, lastSeen: 600 });
  assert.deepEqual(firstLast([[5, 5], [9, 3]] as never, [[NaN, 4]] as never, [['a', 'b']] as never), { firstSeen: null, lastSeen: null });
  assert.deepEqual(firstLast(), { firstSeen: null, lastSeen: null });
});
test('summary counts every status once', () => assert.deepEqual(summarize(['working', 'working', 'idle', 'left', 'absent', 'unconfirmed']), { working: 2, idle: 1, unconfirmed: 1, left: 1, absent: 1 }));
const who = (uid: string, role: string, perms: string[], secretariatId: string | null = null): Viewer => ({ uid, role, permissions: perms, status: 'active', secretariatId });
const owner = who('o', 'office_owner', ROLE_DEFAULT_PERMS.office_owner), root = who('r', 'super_admin', []), sg = who('g', 'secretary_general', ROLE_DEFAULT_PERMS.secretary_general);
const lead = who('l', 'secretariat_leader', ROLE_DEFAULT_PERMS.secretariat_leader, 'secA'), emp = who('e', 'employee', ROLE_DEFAULT_PERMS.employee, 'secA'), emp2 = who('e2', 'employee', ROLE_DEFAULT_PERMS.employee, 'secB');
const member = who('m', 'member', ROLE_DEFAULT_PERMS.member);
const t = (v: Viewer) => ({ uid: v.uid, role: v.role, secretariatId: v.secretariatId });
test('scopes by default: owner/super admin/secretary general = all, secretariat leader = team, employee = self, member = none', () => {
  assert.deepEqual([owner, root, sg, lead, emp, member].map(presenceScope), ['all', 'all', 'all', 'team', 'self', null]);
});
test('an employee sees only themselves', () => { const s = presenceScope(emp)!; assert.equal(canSeePresence(emp, s, t(emp)), true); for (const o of [lead, emp2, sg, owner, root]) assert.equal(canSeePresence(emp, s, t(o)), false, o.uid); });
test('a secretariat leader sees their own secretariat and not another one', () => { const s = presenceScope(lead)!; assert.equal(canSeePresence(lead, s, t(emp)), true); assert.equal(canSeePresence(lead, s, t(emp2)), false); assert.equal(canSeePresence(lead, s, t(lead)), true); });
test('a leader without a secretariat sees only themselves', () => { const l0 = who('l0', 'secretariat_leader', ROLE_DEFAULT_PERMS.secretariat_leader, null); const s = presenceScope(l0)!; assert.equal(canSeePresence(l0, s, t(emp)), false); assert.equal(canSeePresence(l0, s, { uid: 'x', role: 'employee', secretariatId: null }), false); assert.equal(canSeePresence(l0, s, t(l0)), true); });
test('the secretary general sees all employees but not the owner or the system administrator', () => { const s = presenceScope(sg)!; assert.equal(canSeePresence(sg, s, t(emp2)), true); assert.equal(canSeePresence(sg, s, t(lead)), true); assert.equal(canSeePresence(sg, s, t(owner)), false); assert.equal(canSeePresence(sg, s, t(root)), false); });
test('the owner and the super administrator see everyone', () => { for (const v of [owner, root]) { const s = presenceScope(v)!; for (const o of [emp, emp2, lead, sg, owner, root]) assert.equal(canSeePresence(v, s, t(o)), true, v.uid + '>' + o.uid); } });
test('a suspended viewer has no scope', () => assert.equal(presenceScope({ ...owner, status: 'suspended' }), null));
test('the owner role cannot manage accounts or settings by default', () => { const p = ROLE_DEFAULT_PERMS.office_owner; for (const k of ['employees.manage', 'settings.manage', 'backups.manage', 'trash.restore']) assert.equal(p.includes(k), false, k); });
console.log(count + '/' + count + ' passed');
