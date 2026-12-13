// T03 unit tests: mission state machine, duration limit, Cairo wall-clock validation. No database, no network.
import assert from 'node:assert/strict';
import { nextMissionState, validMissionRange, cairoInstant, MAX_MISSION_MS, type MissionStatus, type MissionAction } from '../../server/missionMath.ts';
let count = 0;
const test = (name: string, fn: () => void) => { fn(); count++; console.log('PASS', name); };
const states: MissionStatus[] = ['pending', 'approved', 'running', 'submitted', 'completed', 'rejected', 'cancelled'];
const actions: MissionAction[] = ['approve', 'reject', 'start', 'submit', 'complete', 'cancel', 'correct', 'close_stale'];
const allowed = (owns: boolean, manages: boolean) => states.flatMap((s) => actions.map((a) => [s, a, nextMissionState(s, a, owns, manages)] as const).filter((x) => x[2] !== null).map((x) => `${x[0]}:${x[1]}>${x[2]}`)).sort();

test('the owner can only start, submit and cancel a pending request', () => assert.deepEqual(allowed(true, false), ['approved:start>running', 'pending:cancel>cancelled', 'running:submit>submitted']));
test('an owner who also manages still cannot approve, reject, complete or correct their own mission', () => assert.deepEqual(allowed(true, true), allowed(true, false)));
test('a manager (not the owner) approves/rejects pending, closes submitted, cancels open ones, corrects submitted/completed', () => assert.deepEqual(allowed(false, true), [
  'approved:cancel>cancelled', 'pending:approve>approved', 'pending:cancel>cancelled', 'pending:reject>rejected', 'running:cancel>cancelled', 'running:close_stale>submitted',
  'submitted:cancel>cancelled', 'submitted:complete>completed', 'submitted:correct>submitted', 'completed:correct>completed'].sort()));
test('a user who neither owns nor manages the mission can do nothing', () => assert.deepEqual(allowed(false, false), []));
test('terminal states (rejected, cancelled) accept no action from anyone', () => {
  for (const s of ['rejected', 'cancelled'] as const) for (const a of actions) for (const o of [true, false]) for (const m of [true, false]) assert.equal(nextMissionState(s, a, o, m), null);
});
test('a mission cannot be started before approval, or completed before submission', () => {
  assert.equal(nextMissionState('pending', 'start', true, false), null);
  assert.equal(nextMissionState('running', 'complete', false, true), null);
  assert.equal(nextMissionState('approved', 'complete', false, true), null);
});
const t0 = new Date('2026-01-15T08:00:00Z');
test('duration must be positive and at most 72 hours', () => {
  assert.equal(validMissionRange(t0, new Date(+t0 + 1)), true);
  assert.equal(validMissionRange(t0, t0), false);
  assert.equal(validMissionRange(new Date(+t0 + 1), t0), false);
  assert.equal(validMissionRange(t0, new Date(+t0 + MAX_MISSION_MS)), true);
  assert.equal(validMissionRange(t0, new Date(+t0 + MAX_MISSION_MS + 1)), false);
  assert.equal(validMissionRange(new Date(NaN), t0), false);
});
test('winter wall clock needs +02:00, summer needs +03:00 (Africa/Cairo DST)', () => {
  assert.ok(cairoInstant('2026-01-15T10:00+02:00'));
  assert.equal(cairoInstant('2026-01-15T10:00+03:00'), null);
  assert.ok(cairoInstant('2026-07-15T10:00+03:00'));
  assert.equal(cairoInstant('2026-07-15T10:00+02:00'), null);
  assert.equal(cairoInstant('2026-01-15T10:00:30+02:00')!.toISOString(), '2026-01-15T08:00:30.000Z');
});
test('UTC instants are accepted; other offsets and sloppy formats are refused', () => {
  assert.equal(cairoInstant('2026-01-15T08:00Z')!.toISOString(), '2026-01-15T08:00:00.000Z');
  for (const bad of ['2026-01-15T10:00', '2026-01-15', '2026-01-15T10:00+05:00', 'tomorrow', '', '2026-13-45T10:00+02:00', '2026-02-30T10:00+02:00', '2026-01-15 10:00+02:00']) assert.equal(cairoInstant(bad), null, bad);
});
test('a wall clock that does not exist in Cairo is refused (spring-forward gap)', () => {
  // Egypt moves clocks forward at midnight on the last Friday of April: 2026-04-24 00:00 -> 01:00, so 00:30 does not exist.
  assert.equal(cairoInstant('2026-04-24T00:30+02:00'), null);
  assert.equal(cairoInstant('2026-04-24T00:30+03:00'), null);
  assert.ok(cairoInstant('2026-04-24T01:30+03:00'));
});
console.log(count + '/' + count + ' passed');
