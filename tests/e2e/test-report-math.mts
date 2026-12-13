// T05 unit tests: report period boundaries (half-open, Cairo local days). No database, no network.
import assert from 'node:assert/strict';
import { periodRange, parseLocalDate } from '../../server/reportMath.ts';
let count = 0;
const test = (name: string, fn: () => void) => { fn(); count++; console.log('PASS', name); };
const r = (p: Parameters<typeof periodRange>[0], d: string) => { const x = periodRange(p, d)!; return [x.start, x.endExclusive, x.days]; };
test('daily is exactly that day, half-open', () => { assert.deepEqual(r('daily', '2026-12-13'), ['2026-12-13', '2026-12-14', 1]); const x = periodRange('daily', '2026-12-31')!; assert.equal(x.endExclusive, '2027-01-01'); assert.equal(x.endInclusive, '2026-12-31'); });
test('weekly runs Saturday to Friday whatever day inside the week is given', () => {
  for (const d of ['2026-12-12', '2026-12-13', '2026-12-16', '2026-12-18']) assert.deepEqual(r('weekly', d), ['2026-12-12', '2026-12-19', 7], d);
  assert.deepEqual(r('weekly', '2026-12-19'), ['2026-12-19', '2026-12-26', 7]);
});
test('a week crossing a month and a year boundary', () => { assert.deepEqual(r('weekly', '2027-01-01'), ['2026-12-26', '2027-01-02', 7]); });
test('monthly covers the calendar month, including February of a leap year', () => {
  assert.deepEqual(r('monthly', '2026-12-31'), ['2026-12-01', '2027-01-01', 31]); assert.deepEqual(r('monthly', '2028-02-10'), ['2028-02-01', '2028-03-01', 29]); assert.deepEqual(r('monthly', '2027-02-28'), ['2027-02-01', '2027-03-01', 28]);
});
test('yearly covers the calendar year (365 or 366 days)', () => { assert.deepEqual(r('yearly', '2026-06-15'), ['2026-01-01', '2027-01-01', 365]); assert.deepEqual(r('yearly', '2028-12-31'), ['2028-01-01', '2029-01-01', 366]); });
test('consecutive periods tile with no gap and no overlap', () => {
  for (const p of ['daily', 'weekly', 'monthly', 'yearly'] as const) { let a = periodRange(p, '2026-03-05')!; for (let i = 0; i < 5; i++) { const next = periodRange(p, a.endExclusive)!; assert.equal(next.start, a.endExclusive, p); a = next; } }
});
test('impossible or malformed dates and unknown periods are refused', () => {
  for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '26-1-1', '2026/12/13', '', 'today', '1999-12-31', '2101-01-01', ' 2026-12-13']) assert.equal(periodRange('daily', bad), null, bad);
  assert.equal(periodRange('hourly' as never, '2026-12-13'), null); assert.equal(periodRange('daily', undefined), null); assert.equal(parseLocalDate(20261213), null);
});
test('the daylight-saving days are ordinary single days in this arithmetic (their 23/25 hours come from the database)', () => { assert.deepEqual(r('daily', '2026-04-24'), ['2026-04-24', '2026-04-25', 1]); assert.deepEqual(r('daily', '2026-10-29'), ['2026-10-29', '2026-10-30', 1]); });
console.log(count + '/' + count + ' passed');
