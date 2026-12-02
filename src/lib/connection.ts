// Live connection state shared by the API client and the header badge. "online" only after a real answer from the server; the page never claims a save succeeded without one.
import { resolveApiUrl } from './api';

export type ConnState = 'online' | 'reconnecting' | 'offline';
let state: ConnState = 'online'; let lastOkAt = Date.now(); let started = false;
const listeners = new Set<() => void>();
export const getConnection = () => ({ state, lastOkAt });
export function setConnection(s: ConnState) { if (s === 'online') lastOkAt = Date.now(); if (s !== state || s === 'online') { const changed = s !== state; state = s; if (changed) listeners.forEach((l) => l()); } }
export function subscribeConnection(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
/** local = inside the office network, remote = through the private VPN address (Tailscale MagicDNS) */
export const connectionKind = (): 'local' | 'remote' => (typeof location !== 'undefined' && /\.ts\.net$/i.test(location.hostname) ? 'remote' : 'local');

export function startConnectionMonitor() {
  if (started || typeof window === 'undefined') return; started = true;
  const ping = async () => {
    if (document.visibilityState === 'hidden' && state === 'online') return;
    try { const r = await fetch(resolveApiUrl('/api/health'), { cache: 'no-store', signal: AbortSignal.timeout(5000) }); setConnection(r.ok ? 'online' : 'reconnecting'); } catch { setConnection(navigator.onLine ? 'reconnecting' : 'offline'); }
  };
  window.addEventListener('online', () => void ping()); window.addEventListener('offline', () => setConnection('offline')); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void ping(); });
  const loop = () => { void ping().finally(() => setTimeout(loop, state === 'online' ? 15000 : 3000)); }; setTimeout(loop, 15000);
}
