// Publisher settings read from the environment at call time (tests set them before starting). Nothing here opens a network connection: the publisher only ever writes local files.
import os from 'node:os';
import path from 'node:path';
import { OFFICE_BASE_DIR } from '../storage.ts';

export const CYCLE_MS = 15 * 60_000;                 // contract §3: one snapshot every 15 minutes, even when nothing changed
export const SETTLE_MS = 30 * 60_000;                // a day's figures are cut only 30 minutes after Cairo midnight, then frozen
export const TERMINAL_EVERY_MS = 12 * 3600_000;      // §8.6: terminal envelope every 12 hours …
export const TERMINAL_LAST_INDEX = 28;               // … for 14 days: indexes 0..28 = 29 envelopes (the last at t0 + 14 d)
export const ENROLL_SESSION_MS = 15 * 60_000;
export const PENDING_BURN_MS = 24 * 3600_000;        // §8.3 / §6.3-ج: a rid is burned 24 h after bundle.issued_at when it was not activated
export const MAX_OPEN_SESSIONS = 2;
export const MAX_SESSIONS_PER_HOUR = 5;
export const MAX_CODE_ATTEMPTS = 3;
export const MAX_LOCKED_STREAK = 3;
export const MAX_ACTIVE_DEVICES = 10;
export const KEY_VALIDITY_MS = 365 * 86400_000;

export type MonitorProfile = 'synthetic' | 'production';
export const profile = (): MonitorProfile => (process.env.POMS_MONITOR_PROFILE === 'production' ? 'production' : 'synthetic');
export const outDir = () => path.resolve(process.env.POMS_MONITOR_OUT_DIR?.trim() || path.join(OFFICE_BASE_DIR, 'monitor-out'));
export const sourceUrl = () => process.env.POMS_MONITOR_SOURCE_URL?.trim() || (profile() === 'synthetic' ? './fixtures/live/snapshot.json' : '');
/** Monitor keys live in their own sub-directory of the per-user key directory, apart from the POMS update keys (those are public in server/system/trusted-keys.json; their private half is off the machine). */
export const monitorKeyDir = () => path.resolve(process.env.POMS_MONITOR_KEY_DIR?.trim() || path.join(process.env.POMS_KEY_DIR?.trim() || path.join(process.env.XDG_DATA_HOME?.trim() || path.join(os.homedir(), '.local', 'share'), 'poms', 'keys'), 'monitor'));
/** Live availability (upload) is a different, later decision: this build has no code that can do it. */
export const LIVE_UPLOAD = false as const;
