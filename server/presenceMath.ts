// T04 live presence: pure derivation from the T02 figures (app_activity_days + the in-memory checkpoints). Nothing here measures anything itself.
import type { Span } from './activityMath.ts';
import { hasPermission, getRoleLevel } from './rbac.ts';
export type PresenceStatus = 'working' | 'idle' | 'unconfirmed' | 'left' | 'absent';
// A sample is accepted every 20 s and a gap of 35 s breaks continuity, so a last observed second this recent is still "in progress" (restart, one missed sample).
export const RECENT_SECONDS = 90;
export interface PresenceInput { liveState: 'active' | 'idle' | 'unknown'; liveTabs: number; firstSeen: number | null; lastSeen: number | null; nowSec: number }
export function derivePresence(i: PresenceInput): PresenceStatus {
  if (i.liveTabs > 0 && i.liveState === 'active') return 'working';
  if (i.liveTabs > 0 && i.liveState === 'idle') return 'idle';
  // Focus without a confirmed interaction yet, or a fresh sample after a restart: say so instead of guessing.
  if (i.liveTabs > 0) return 'unconfirmed';
  if (i.lastSeen !== null && i.nowSec - i.lastSeen <= RECENT_SECONDS) return 'unconfirmed';
  if (i.firstSeen !== null) return 'left';
  return 'absent';
}
export function firstLast(...lists: Span[][]): { firstSeen: number | null; lastSeen: number | null } {
  let first: number | null = null, last: number | null = null;
  for (const spans of lists) for (const s of spans) {
    if (!Array.isArray(s) || s.length !== 2 || !Number.isFinite(s[0]) || !Number.isFinite(s[1]) || s[1] <= s[0]) continue;
    if (first === null || s[0] < first) first = s[0];
    if (last === null || s[1] > last) last = s[1];
  }
  return { firstSeen: first, lastSeen: last };
}
export function summarize(statuses: PresenceStatus[]) {
  const out: Record<PresenceStatus, number> = { working: 0, idle: 0, unconfirmed: 0, left: 0, absent: 0 };
  for (const s of statuses) out[s]++;
  return out;
}

export type PresenceScope = 'all' | 'team' | 'self';
export interface Viewer { uid: string; role: string; permissions: string[]; status?: string; secretariatId?: string | null }
export interface Target { uid: string; role: string; secretariatId?: string | null }

export function presenceScope(me: Viewer): PresenceScope | null {
  if (hasPermission(me, 'presence.all')) return 'all';
  if (hasPermission(me, 'presence.team')) return 'team';
  if (hasPermission(me, 'presence.self')) return 'self';
  return null;
}
// Everyone sees themselves. A wider scope never reveals an account ranked above the viewer (only the owner may see every account); "team" means the viewer's own secretariat.
export function canSeePresence(me: Viewer, scope: PresenceScope, target: Target): boolean {
  if (target.uid === me.uid) return true;
  if (scope === 'self') return false;
  if (me.role !== 'office_owner' && getRoleLevel(target.role) > getRoleLevel(me.role)) return false;
  if (scope === 'all') return true;
  const mine = (me.secretariatId ?? '').trim();
  return mine !== '' && (target.secretariatId ?? '').trim() === mine;
}
