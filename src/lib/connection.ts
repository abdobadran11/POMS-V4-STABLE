// Live connection state shared by the API client and the header badge. "online" only after a real answer from the server; the page never claims a save succeeded without one.
import { resolveApiUrl } from './api';

export type ConnState = 'online' | 'reconnecting' | 'offline';
/** why the connection is not "online": this device has no network, the office server cannot be reached, or the server answers but its database does not */
export type ConnReason = 'none' | 'device' | 'server' | 'database';
let state: ConnState = 'online'; let reason: ConnReason = 'none'; let lastOkAt = Date.now(); let started = false;
const listeners = new Set<() => void>();
export const getConnection = () => ({ state, reason, lastOkAt });
export const getConnectionKey = () => `${state}|${reason}`;
export function setConnection(s: ConnState, why?: ConnReason) {
  if (s === 'online') lastOkAt = Date.now();
  const r: ConnReason = s === 'online' ? 'none' : why ?? (reason === 'none' ? (s === 'offline' ? 'device' : 'server') : reason);
  const changed = s !== state || r !== reason; state = s; reason = r; if (changed) listeners.forEach((l) => l());
}
export function subscribeConnection(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
/** local = inside the office network, remote = through the private VPN address (Tailscale MagicDNS) */
export const connectionKind = (): 'local' | 'remote' => (typeof location !== 'undefined' && /\.ts\.net$/i.test(location.hostname) ? 'remote' : 'local');

export interface Health { server: 'up' | 'down'; database: 'ok' | 'down'; version?: string; ms: number }
/** One real check of the office server and its database (`/api/health`). A reply that is not our JSON (proxy error page, captive portal) counts as the server being down. */
export async function probeHealth(timeoutMs = 5000): Promise<Health> {
  const t0 = Date.now();
  try {
    const r = await fetch(resolveApiUrl('/api/health'), { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    const j = (await r.json().catch(() => null)) as { status?: string; database?: string; version?: string } | null;
    if (!j || typeof j.status !== 'string') return { server: 'down', database: 'down', ms: Date.now() - t0 };
    return { server: 'up', database: r.ok && j.status === 'ok' ? 'ok' : 'down', version: j.version, ms: Date.now() - t0 };
  } catch { return { server: 'down', database: 'down', ms: Date.now() - t0 }; }
}
export const reasonOf = (h: Health): ConnReason => (h.server === 'down' ? (typeof navigator !== 'undefined' && navigator.onLine === false ? 'device' : 'server') : h.database === 'down' ? 'database' : 'none');

export function startConnectionMonitor() {
  if (started || typeof window === 'undefined') return; started = true;
  const ping = async () => {
    if (document.visibilityState === 'hidden' && state === 'online') return;
    const h = await probeHealth(); const why = reasonOf(h); if (why === 'none') setConnection('online'); else setConnection(why === 'device' ? 'offline' : 'reconnecting', why);
  };
  window.addEventListener('online', () => void ping()); window.addEventListener('offline', () => setConnection('offline', 'device')); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void ping(); });
  const loop = () => { void ping().finally(() => setTimeout(loop, state === 'online' ? 15000 : 3000)); }; setTimeout(loop, 15000);
}
