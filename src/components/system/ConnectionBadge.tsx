import React, { useEffect, useSyncExternalStore } from 'react';
import { Wifi, WifiOff, Globe } from 'lucide-react';
import { connectionKind, getConnection, startConnectionMonitor, subscribeConnection } from '../../lib/connection';

/** Header badge: real connection state (answered by the server), and whether this tab talks to the office locally or through the private remote address. */
export function ConnectionBadge() {
  const snap = useSyncExternalStore(subscribeConnection, () => getConnection().state);
  useEffect(() => { startConnectionMonitor(); }, []);
  const kind = connectionKind(); const ok = snap === 'online';
  const label = ok ? (kind === 'remote' ? 'متصل عن بُعد' : 'متصل بالمكتب') : snap === 'reconnecting' ? 'انقطع الاتصال… إعادة المحاولة' : 'لا يوجد اتصال';
  const Icon = ok ? (kind === 'remote' ? Globe : Wifi) : WifiOff;
  return (
    <span role="status" aria-live="polite" data-testid="conn-badge" data-state={snap} data-kind={kind} title={`حالة الاتصال: ${label}`}
      className={`no-print inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${ok ? 'border-emerald-300 text-emerald-700 bg-emerald-50' : 'border-amber-400 text-amber-800 bg-amber-50'}`}>
      <Icon className="w-3.5 h-3.5" aria-hidden /> <span className="hidden xl:inline">{label}</span>
    </span>
  );
}
